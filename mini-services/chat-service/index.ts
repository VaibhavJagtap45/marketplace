import { randomUUID } from 'crypto'
import { createServer } from 'http'
import { MongoClient } from 'mongodb'
import { Server } from 'socket.io'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required for the chat service')
}

const mongo = new MongoClient(databaseUrl)
await mongo.connect()

const db = mongo.db()
const users = db.collection<UserDocument>('User')
const participants = db.collection<ConversationParticipantDocument>('ConversationParticipant')
const conversations = db.collection<ConversationDocument>('Conversation')
const messages = db.collection<MessageDocument>('Message')
const notifications = db.collection<NotificationDocument>('Notification')
const announcements = db.collection<PlatformAnnouncementDocument>('PlatformAnnouncement')

const httpServer = createServer()
const io = new Server(httpServer, {
  // Standard socket.io path (/socket.io/) so a plain reverse proxy
  // (CyberPanel/OpenLiteSpeed, Nginx, etc.) works without URL rewrites and
  // matches the client default. Override with SOCKET_IO_PATH for a custom
  // gateway (e.g. the legacy Caddy setup used SOCKET_IO_PATH=/).
  path: process.env.SOCKET_IO_PATH || '/socket.io/',
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
  pingTimeout: 60000,
  pingInterval: 25000,
})

interface AuthUser {
  userId: string
  name: string
  email: string
  role: string
}

interface UserDocument {
  _id: string
  name: string
  email: string
  role: string
  status: string
  avatarUrl?: string | null
}

interface ConversationDocument {
  _id: string
  updatedAt: Date
}

interface ConversationParticipantDocument {
  _id: string
  conversationId: string
  userId: string
}

interface MessageDocument {
  _id: string
  conversationId: string
  senderId: string
  content: string
  fileUrl: string | null
  readAt: Date | null
  createdAt: Date
}

interface NotificationDocument {
  _id: string
  userId: string
  type: string
  title: string
  message: string
  link: string | null
  isRead: boolean
  createdAt: Date
}

interface PlatformAnnouncementDocument {
  _id: string
  title: string
  message: string
  type: string
  createdById: string
  createdAt: Date
}

interface SendMessagePayload {
  conversationId: string
  content: string
  fileUrl?: string
}

interface TypingPayload {
  conversationId: string
}

interface MarkReadPayload {
  messageId: string
  conversationId: string
}

const onlineUsers = new Map<string, string>()

function newId(prefix: string) {
  return `${prefix}_${randomUUID()}`
}

function setUserOnline(userId: string, socketId: string) {
  onlineUsers.set(userId, socketId)
  io.emit('user-online', { userId })
}

function setUserOffline(userId: string) {
  onlineUsers.delete(userId)
  io.emit('user-offline', { userId })
}

async function getUserById(userId: string) {
  return users.findOne(
    { _id: userId },
    { projection: { _id: 1, name: 1, email: 1, role: 1, status: 1, avatarUrl: 1 } }
  )
}

async function getConversationParticipant(conversationId: string, userId: string) {
  return participants.findOne(
    { conversationId, userId },
    { projection: { _id: 1 } }
  )
}

async function getOtherParticipants(conversationId: string, excludeUserId: string) {
  return participants
    .find({ conversationId, userId: { $ne: excludeUserId } })
    .project<{ userId: string }>({ _id: 0, userId: 1 })
    .toArray()
}

async function createMessage(
  conversationId: string,
  senderId: string,
  content: string,
  fileUrl: string | null
) {
  const id = newId('msg')
  const now = new Date()
  await messages.insertOne({
    _id: id,
    conversationId,
    senderId,
    content,
    fileUrl,
    readAt: null,
    createdAt: now,
  })
  await conversations.updateOne({ _id: conversationId }, { $set: { updatedAt: now } })

  const sender = await getUserById(senderId)
  return {
    id,
    conversationId,
    senderId,
    content,
    fileUrl,
    readAt: null,
    createdAt: now.toISOString(),
    sender: sender
      ? { id: sender._id, name: sender.name, avatarUrl: sender.avatarUrl ?? null }
      : null,
  }
}

async function markMessageRead(messageId: string) {
  const now = new Date()
  await messages.updateOne({ _id: messageId, readAt: null }, { $set: { readAt: now } })
  return now.toISOString()
}

function buildNotification(
  userId: string,
  type: string,
  title: string,
  message: string,
  link: string | null
): NotificationDocument {
  return {
    _id: newId('notif'),
    userId,
    type,
    title,
    message,
    link,
    isRead: false,
    createdAt: new Date(),
  }
}

async function createNotification(
  userId: string,
  type: string,
  title: string,
  message: string,
  link: string | null
) {
  await notifications.insertOne(buildNotification(userId, type, title, message, link))
}

async function createNotifications(
  userIds: string[],
  type: string,
  title: string,
  message: string,
  link: string | null
) {
  if (userIds.length === 0) return
  await notifications.insertMany(
    userIds.map((userId) => buildNotification(userId, type, title, message, link))
  )
}

async function createPlatformAnnouncement(
  title: string,
  message: string,
  type: string,
  createdById: string
) {
  await announcements.insertOne({
    _id: newId('ann'),
    title,
    message,
    type,
    createdById,
    createdAt: new Date(),
  })
}

async function getActiveUserIds() {
  return users
    .find({ status: 'ACTIVE' })
    .project<{ _id: string }>({ _id: 1 })
    .map((user) => user._id)
    .toArray()
}

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth.token || socket.handshake.query.token
    if (!token || typeof token !== 'string') {
      socket.data.user = null
      return next()
    }

    let userId = token
    if (token.includes('.')) {
      try {
        const parts = token.split('.')
        const payload = JSON.parse(atob(parts[1]))
        userId = payload.id || payload.sub || payload.userId
      } catch {
        // Fall back to the development user ID token.
      }
    }

    const user = userId ? await getUserById(userId) : null
    if (user && user.status !== 'BANNED' && user.status !== 'SUSPENDED') {
      socket.data.user = {
        userId: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      }
      return next()
    }

    socket.data.user = null
    next()
  } catch (error) {
    console.error('Socket auth error:', error)
    socket.data.user = null
    next()
  }
})

io.on('connection', (socket) => {
  const user: AuthUser | null = socket.data.user
  if (!user) {
    socket.emit('auth-error', { message: 'Authentication required' })
    return
  }

  console.log(`User connected: ${user.name} (${user.userId}) - socket: ${socket.id}`)
  socket.join(`user:${user.userId}`)
  setUserOnline(user.userId, socket.id)
  socket.emit('authenticated', { userId: user.userId, name: user.name })

  socket.on('join-conversation', async (conversationId: string) => {
    if (await getConversationParticipant(conversationId, user.userId)) {
      socket.join(`conversation:${conversationId}`)
    }
  })

  socket.on('leave-conversation', (conversationId: string) => {
    socket.leave(`conversation:${conversationId}`)
    socket.to(`conversation:${conversationId}`).emit('user-stop-typing', {
      userId: user.userId,
      conversationId,
    })
  })

  socket.on(
    'send-message',
    async (payload: SendMessagePayload, callback?: (response: unknown) => void) => {
      try {
        const { conversationId, content, fileUrl } = payload
        if (!content?.trim()) {
          callback?.({ error: 'Message content is required' })
          return
        }

        if (!(await getConversationParticipant(conversationId, user.userId))) {
          callback?.({ error: 'You are not a participant in this conversation' })
          return
        }

        const messageData = await createMessage(
          conversationId,
          user.userId,
          content.trim(),
          fileUrl || null
        )
        io.to(`conversation:${conversationId}`).emit('new-message', messageData)

        const otherParticipants = await getOtherParticipants(conversationId, user.userId)
        for (const participant of otherParticipants) {
          await createNotification(
            participant.userId,
            'new_message',
            'New Message',
            `${user.name} sent you a message`,
            `/messages?conversation=${conversationId}`
          )
          io.to(`user:${participant.userId}`).emit('notification', {
            type: 'new_message',
            title: 'New Message',
            message: `${user.name} sent you a message`,
            link: `/messages?conversation=${conversationId}`,
            conversationId,
            fromUser: { id: user.userId, name: user.name },
          })
        }

        socket.to(`conversation:${conversationId}`).emit('user-stop-typing', {
          userId: user.userId,
          conversationId,
        })
        callback?.({ success: true, message: messageData })
      } catch (error) {
        console.error('Error sending message:', error)
        callback?.({ error: 'Failed to send message' })
      }
    }
  )

  socket.on('typing', async ({ conversationId }: TypingPayload) => {
    if (await getConversationParticipant(conversationId, user.userId)) {
      socket.to(`conversation:${conversationId}`).emit('user-typing', {
        userId: user.userId,
        conversationId,
        userName: user.name,
      })
    }
  })

  socket.on('stop-typing', ({ conversationId }: TypingPayload) => {
    socket.to(`conversation:${conversationId}`).emit('user-stop-typing', {
      userId: user.userId,
      conversationId,
    })
  })

  socket.on(
    'mark-read',
    async ({ messageId, conversationId }: MarkReadPayload, callback?: (response: unknown) => void) => {
      try {
        if (!(await getConversationParticipant(conversationId, user.userId))) {
          callback?.({ error: 'Not a participant' })
          return
        }

        const readAt = await markMessageRead(messageId)
        io.to(`conversation:${conversationId}`).emit('message-read', {
          messageId,
          readAt,
          readBy: user.userId,
          conversationId,
        })
        callback?.({ success: true, readAt })
      } catch (error) {
        console.error('Error marking message as read:', error)
        callback?.({ error: 'Failed to mark message as read' })
      }
    }
  )

  socket.on('get-online-status', (userIds: string[], callback?: (response: unknown) => void) => {
    const status: Record<string, boolean> = {}
    for (const userId of userIds) status[userId] = onlineUsers.has(userId)
    callback?.(status)
  })

  socket.on(
    'broadcast',
    async (
      payload: { title: string; message: string; type?: string },
      callback?: (response: unknown) => void
    ) => {
      try {
        if (user.role !== 'SUPER_ADMIN' && user.role !== 'MODERATOR') {
          callback?.({ error: 'Insufficient permissions' })
          return
        }

        const { title, message, type = 'system' } = payload
        const activeUserIds = await getActiveUserIds()
        await createNotifications(activeUserIds, type, title, message, null)
        await createPlatformAnnouncement(title, message, type, user.userId)
        io.emit('broadcast', { title, message, type, from: user.name })
        callback?.({ success: true, recipientCount: activeUserIds.length })
      } catch (error) {
        console.error('Error broadcasting:', error)
        callback?.({ error: 'Failed to broadcast' })
      }
    }
  )

  socket.on('disconnect', (reason) => {
    console.log(`User disconnected: ${user.name} (${user.userId}) - reason: ${reason}`)
    setUserOffline(user.userId)
  })

  socket.on('error', (error) => {
    console.error(`Socket error (${socket.id}):`, error)
  })
})

const PORT = Number(process.env.PORT || 3003)
httpServer.listen(PORT, () => {
  console.log(`Chat service (Socket.IO + MongoDB) running on port ${PORT}`)
})

async function shutdown(signal: string) {
  console.log(`Received ${signal}, shutting down chat service...`)
  httpServer.close(async () => {
    await mongo.close()
    process.exit(0)
  })
}

process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

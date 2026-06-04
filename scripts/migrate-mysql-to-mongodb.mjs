import mysql from "mysql2/promise";
import { MongoClient } from "mongodb";

try {
  process.loadEnvFile?.(".env");
} catch {
  // Hosted or CI executions can provide environment variables directly.
}

const sourceUrl = process.env.MYSQL_DATABASE_URL?.trim();
const targetUrl = process.env.DATABASE_URL?.trim();
const replaceExisting = process.argv.includes("--replace");
const dryRun = process.argv.includes("--dry-run");

const collections = [
  "User",
  "Profile",
  "Project",
  "Transaction",
  "Review",
  "Conversation",
  "ConversationParticipant",
  "Message",
  "Dispute",
  "AuditLog",
  "CommissionLog",
  "Notification",
  "NotificationPref",
  "SavedAuthor",
  "PlatformSetting",
  "EmailVerification",
  "PasswordReset",
  "Payout",
  "PlatformAnnouncement",
  "SupportTicket",
  "ProjectReview",
];

const booleanFields = new Map([
  ["Profile", ["isVerified"]],
  ["Review", ["flagged"]],
  ["Notification", ["isRead"]],
  [
    "NotificationPref",
    [
      "newSale",
      "newMessage",
      "reviewReceived",
      "transactionUpdate",
      "accountUpdate",
      "payoutProcessed",
      "disputeUpdate",
    ],
  ],
  ["PasswordReset", ["used"]],
  ["Project", ["featured"]],
]);

function fail(message) {
  console.error(`\n[migrate] ${message}\n`);
  process.exit(1);
}

function validateEnvironment() {
  if (!sourceUrl?.startsWith("mysql://")) {
    fail("MYSQL_DATABASE_URL must contain the source MySQL connection string.");
  }

  if (!targetUrl?.startsWith("mongodb://") && !targetUrl?.startsWith("mongodb+srv://")) {
    fail("DATABASE_URL must contain the target MongoDB connection string.");
  }

  const target = new URL(targetUrl);
  if (!target.pathname.replace(/^\//, "")) {
    fail("DATABASE_URL must include an explicit target MongoDB database name.");
  }
}

function normalizeDocument(collectionName, row) {
  const { id, ...fields } = row;
  const document = { _id: String(id), ...fields };

  for (const field of booleanFields.get(collectionName) ?? []) {
    document[field] = Boolean(document[field]);
  }

  return document;
}

async function migrateCollection(source, target, collectionName) {
  const [rows] = await source.query(`SELECT * FROM \`${collectionName}\``);
  const documents = rows.map((row) => normalizeDocument(collectionName, row));

  if (dryRun || documents.length === 0) {
    console.log(`[migrate] ${collectionName}: ${documents.length} record(s)${dryRun ? " (dry run)" : ""}`);
    return;
  }

  const collection = target.collection(collectionName);
  if (replaceExisting) {
    await collection.deleteMany({});
  }

  await collection.bulkWrite(
    documents.map((document) => ({
      replaceOne: {
        filter: { _id: document._id },
        replacement: document,
        upsert: true,
      },
    })),
    { ordered: false }
  );

  console.log(`[migrate] ${collectionName}: ${documents.length} record(s) copied`);
}

async function main() {
  validateEnvironment();

  const source = await mysql.createConnection(sourceUrl);
  const mongo = new MongoClient(targetUrl);

  try {
    await mongo.connect();
    const target = mongo.db();

    console.log(`[migrate] Copying MySQL data into MongoDB database "${target.databaseName}"`);
    if (replaceExisting) {
      console.log("[migrate] --replace enabled: target collections will be cleared before each copy.");
    }

    for (const collectionName of collections) {
      await migrateCollection(source, target, collectionName);
    }

    console.log(`[migrate] Completed${dryRun ? " dry run" : ""}.`);
  } finally {
    await source.end();
    await mongo.close();
  }
}

main().catch((error) => {
  console.error("[migrate] Failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});

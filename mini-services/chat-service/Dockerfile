FROM oven/bun:1-alpine
WORKDIR /app

COPY package.json bun.lockb ./
RUN bun install --production --frozen-lockfile

COPY index.ts ./

EXPOSE 3003
CMD ["bun", "index.ts"]

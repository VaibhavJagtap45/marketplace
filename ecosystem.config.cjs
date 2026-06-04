// PM2 ecosystem for CyberPanel deployment.
// Starts BOTH the Next.js website and the Socket.IO chat service.
//
// Usage (from this folder, after `npm run build` and `bun install` in the
// chat service):
//   pm2 start ecosystem.config.cjs
//   pm2 save
//   pm2 startup     # run the command it prints, so PM2 survives reboots
//
// Single source of truth: this file reads the root `.env` and injects those
// values into each process, so you don't need a separate .env per service and
// the standalone Next server doesn't depend on .env auto-loading.

const fs = require("fs");
const path = require("path");

// Minimal .env parser (no extra dependency needed).
function parseEnv(file) {
  const env = {};
  if (!fs.existsSync(file)) return env;
  for (let line of fs.readFileSync(file, "utf8").split("\n")) {
    line = line.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
  return env;
}

const root = __dirname;
const rootEnv = parseEnv(path.join(root, ".env"));

// Path to the Bun binary. Override with BUN_PATH if installed elsewhere
// (check with: which bun). Default assumes root installed it (~/.bun/bin/bun).
const bunPath =
  process.env.BUN_PATH ||
  path.join(process.env.HOME || "/root", ".bun", "bin", "bun");

module.exports = {
  apps: [
    {
      // The Next.js marketplace website (standalone server).
      name: "marketplace",
      cwd: root,
      script: ".next/standalone/server.js",
      interpreter: "node",
      env: {
        ...rootEnv, // DATABASE_URL, NEXTAUTH_SECRET, NEXTAUTH_URL, NEXT_PUBLIC_SOCKET_IO_URL, ...
        NODE_ENV: "production",
        HOSTNAME: "127.0.0.1", // bind locally; OpenLiteSpeed proxies to it
        PORT: "3000",
      },
      max_memory_restart: "1G",
      autorestart: true,
      time: true, // timestamped logs
    },
    {
      // The Socket.IO + MongoDB chat service (Bun / TypeScript).
      name: "chat",
      cwd: path.join(root, "mini-services", "chat-service"),
      script: "index.ts",
      interpreter: bunPath,
      env: {
        DATABASE_URL: rootEnv.DATABASE_URL,
        PORT: "3003",
        // SOCKET_IO_PATH defaults to /socket.io/ (matches the website client).
      },
      max_memory_restart: "500M",
      autorestart: true,
      time: true,
    },
  ],
};

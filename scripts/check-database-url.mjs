try {
  process.loadEnvFile?.(".env");
} catch {
  // Hosted builds provide environment variables directly.
}

const url = process.env.DATABASE_URL?.trim();

if (!url) {
  console.error(
    "\n[build] DATABASE_URL is not set.\n" +
      "Add an Atlas MongoDB connection string in your hosting environment, for example:\n" +
      "  mongodb+srv://USERNAME:PASSWORD@CLUSTER.mongodb.net/marketplace?retryWrites=true&w=majority\n"
  );
  process.exit(1);
}

if (!url.startsWith("mongodb://") && !url.startsWith("mongodb+srv://")) {
  console.error(
    "\n[build] DATABASE_URL must start with mongodb:// or mongodb+srv://.\n" +
      `Current value starts with: ${url.slice(0, 14)}...\n`
  );
  process.exit(1);
}

let parsed;
try {
  parsed = new URL(url);
} catch {
  console.error("\n[build] DATABASE_URL is not a valid MongoDB connection string.\n");
  process.exit(1);
}

const databaseName = parsed.pathname.replace(/^\//, "");
if (!databaseName) {
  console.error(
    "\n[build] DATABASE_URL must include an explicit database name.\n" +
      "Example: mongodb+srv://USERNAME:PASSWORD@CLUSTER.mongodb.net/marketplace\n"
  );
  process.exit(1);
}

console.log(`[build] DATABASE_URL looks valid for MongoDB database "${databaseName}" (host hidden).`);

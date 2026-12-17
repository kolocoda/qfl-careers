import { getDbRuntime, closeDb } from "./client";

async function main() {
  const runtime = await getDbRuntime();
  console.log(`Database ready (${runtime.driver}). Migrations verified.`);
  await closeDb();
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});


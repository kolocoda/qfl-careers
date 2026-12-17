import { closeDb } from "./client";
import { importCatalogueProfiles } from "@/services/catalogue-service";

async function main() {
  const report = await importCatalogueProfiles({ dryRun: false, actorRole: "cli" });
  console.log("Catalogue import complete:", JSON.stringify(report, null, 2));
  await closeDb();
}

main().catch((err) => {
  console.error("Catalogue import failed:", err);
  process.exit(1);
});


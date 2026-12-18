import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { importCatalogueProfiles } from "@/services/catalogue-service";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import type { RawCatalogueProfile } from "@/data/qfl-catalogue-64";

export const runtime = "nodejs";

const importSchema = z.object({
  dryRun: z.boolean().default(true),
  profiles: z.array(z.any()).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { roles: ["admin", "recruiter"] },
      "catalogue:import"
    );
    const parsed = await parseStrictJson(req, importSchema, {
      maxBytes: 1024 * 1024,
      skipInjectionScan: true,
    });
    const report = await importCatalogueProfiles({
      profiles: parsed.profiles as RawCatalogueProfile[] | undefined,
      dryRun: parsed.dryRun,
      actorId: session.userId,
      actorRole: session.role,
    });
    return jsonOk(report, 200);
  } catch (err) {
    return handleApiError(err, req);
  }
}


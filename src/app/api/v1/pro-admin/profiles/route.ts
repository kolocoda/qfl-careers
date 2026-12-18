import { NextRequest } from "next/server";
import { asc } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { roleProfiles } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { resolveProfileConflict, updateLocalProfile } from "@/services/catalogue-service";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireStaffRequest(req, {}, "profiles:list");
    const db = await getDb();
    const rows = await db.select().from(roleProfiles).orderBy(asc(roleProfiles.sourceId));
    return jsonOk({ items: rows, total: rows.length });
  } catch (err) {
    return handleApiError(err, req);
  }
}

const patchSchema = z.object({
  profileId: z.string().min(1),
  action: z.enum(["edit", "resolve_conflict"]).default("edit"),
  title: z.string().min(2).max(160).optional(),
  department: z.string().min(2).max(120).optional(),
  productLine: z.string().min(2).max(120).optional(),
  privateImportNotes: z.string().max(2000).optional(),
  strategy: z.enum(["accept_incoming", "keep_local"]).optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { roles: ["admin", "recruiter"] },
      "profiles:update"
    );
    const parsed = await parseStrictJson(req, patchSchema, {
      skipInjectionScanFields: ["title", "privateImportNotes"],
    });

    if (parsed.action === "resolve_conflict") {
      if (!parsed.strategy) {
        return jsonOk({ error: { code: "MISSING_STRATEGY", message: "Choose accept_incoming or keep_local." } }, 422);
      }
      await resolveProfileConflict({
        profileId: parsed.profileId,
        strategy: parsed.strategy,
        actorId: session.userId,
        actorRole: session.role,
      });
      return jsonOk({ ok: true });
    }

    const updated = await updateLocalProfile({
      profileId: parsed.profileId,
      title: parsed.title,
      department: parsed.department,
      productLine: parsed.productLine,
      privateImportNotes: parsed.privateImportNotes,
      actorId: session.userId,
      actorRole: session.role,
    });
    return jsonOk({ profile: updated });
  } catch (err) {
    return handleApiError(err, req);
  }
}


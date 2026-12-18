import { NextRequest } from "next/server";
import { listEditableJobs } from "@/services/job-editor";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { createRequisitionAndPostingFromProfile } from "@/services/jobs-service";
import { parseWatToUtc } from "@/lib/env";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "jobs:list");
    const items = await listEditableJobs(session);
    return jsonOk({ items, total: items.length });
  } catch (err) {
    return handleApiError(err, req);
  }
}

const createSchema = z.object({
  profileId: z.string().min(1),
  headcountTarget: z.number().int().min(1).max(200).optional(),
  cycle: z.string().min(2).max(40).optional(),
  budgetApprovalRef: z.string().max(120).optional(),
  slug: z.string().min(3).max(80).optional(),
  salaryMin: z.number().int().positive().optional(),
  salaryMax: z.number().int().positive().optional(),
  opensAtWat: z.string().nullable().optional(),
  closesAtWat: z.string().nullable().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { roles: ["admin", "recruiter"] },
      "jobs:create"
    );
    const parsed = await parseStrictJson(req, createSchema);
    const { opensAtWat, closesAtWat, ...rest } = parsed;
    const result = await createRequisitionAndPostingFromProfile({
      ...rest,
      opensAt: opensAtWat ? parseWatToUtc(opensAtWat) : null,
      closesAt: closesAtWat ? parseWatToUtc(closesAtWat) : null,
      actor: session,
    });
    return jsonOk(result, 201);
  } catch (err) {
    return handleApiError(err, req);
  }
}


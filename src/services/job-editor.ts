import { desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db/client";
import { postings, postingVersions, questions, requisitions, roleProfiles, rubricVersions } from "@/db/schema";
import { getScopedRequisitionIds, type StaffSession } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { computeEffectivePublicStatus } from "./jobs-service";

export async function listEditableJobs(session: StaffSession) {
  const scope = await getScopedRequisitionIds(session);
  const caps = getAdminCapabilities(session);
  const db = await getDb();
  const rows = await db.select({
    posting: postings, requisition: requisitions, profileSourceId: roleProfiles.sourceId,
    profileClassification: roleProfiles.classification,
  }).from(postings)
    .innerJoin(roleProfiles, eq(postings.profileId, roleProfiles.id))
    .leftJoin(requisitions, eq(postings.requisitionId, requisitions.id))
    .orderBy(desc(postings.updatedAt));
  const allowed = rows.filter(({posting: p}) => p.intakeType !== "vendor_brief" &&
    (p.requisitionId ? scope === null || scope.includes(p.requisitionId) : caps.canViewPosInterest));
  if (!allowed.length) return [];

  const [versions, rubrics] = await Promise.all([
    db.selectDistinctOn([postingVersions.postingId]).from(postingVersions)
      .where(inArray(postingVersions.postingId, allowed.map(r => r.posting.id)))
      .orderBy(postingVersions.postingId, desc(postingVersions.versionNumber)),
    db.select().from(rubricVersions)
      .where(inArray(rubricVersions.requisitionId, allowed.flatMap(r => r.requisition ? [r.requisition.id] : [])))
      .orderBy(desc(rubricVersions.versionNumber)),
  ]);
  const prompts = await db.select().from(questions)
    .where(inArray(questions.postingVersionId, versions.map(v => v.id))).orderBy(questions.position);
  return allowed.flatMap(row => {
    const version = versions.find(v => v.postingId === row.posting.id);
    if (!version) return [];
    return [{
      ...row, version, effectiveStatus: computeEffectivePublicStatus(row.posting),
      questions: prompts.filter(q => q.postingVersionId === version.id),
      rubrics: rubrics.filter(r => r.requisitionId === row.posting.requisitionId),
    }];
  });
}

export type EditableJob = Awaited<ReturnType<typeof listEditableJobs>>[number];

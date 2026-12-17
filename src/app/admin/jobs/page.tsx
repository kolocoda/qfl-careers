import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { getScopedRequisitionIds, getServerStaffSession } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { getDb } from "@/db/client";
import { postings, postingVersions, questions, requisitions, roleProfiles, rubricVersions } from "@/db/schema";
import { AdminShell } from "@/components/admin/AdminShell";
import { JobsManagerClient } from "@/components/admin/JobsManagerClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminJobsPage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/admin/login");

  const scopedReqIds = await getScopedRequisitionIds(session);
  const db = await getDb();

  const rows = await db
    .select({
      posting: postings,
      version: postingVersions,
      req: requisitions,
      profile: roleProfiles,
    })
    .from(postings)
    .innerJoin(postingVersions, eq(postings.currentVersionId, postingVersions.id))
    .innerJoin(roleProfiles, eq(postings.profileId, roleProfiles.id))
    .leftJoin(requisitions, eq(postings.requisitionId, requisitions.id))
    .orderBy(desc(postings.updatedAt));

  const caps = getAdminCapabilities(session);
  const filtered = rows.filter((r) => {
    if (scopedReqIds === null) return true;
    if (r.posting.requisitionId && scopedReqIds.includes(r.posting.requisitionId)) return true;
    return r.posting.intakeType === "interest" && caps.canViewPosInterest;
  });

  const [allQuestions, allRubrics] = await Promise.all([
    db.select().from(questions),
    db.select().from(rubricVersions),
  ]);

  const items = filtered.map((r) => ({
    posting: {
      id: r.posting.id,
      slug: r.posting.slug,
      intakeType: r.posting.intakeType,
      state: r.posting.state,
      opensAt: r.posting.opensAt?.toISOString() ?? null,
      closesAt: r.posting.closesAt?.toISOString() ?? null,
      requisitionId: r.posting.requisitionId,
    },
    version: {
      id: r.version.id,
      versionNumber: r.version.versionNumber,
      publicContent: {
        title: r.version.publicContent.title,
        department: r.version.publicContent.department,
        productLine: r.version.publicContent.productLine,
      },
    },
    requisition: r.req
      ? {
          id: r.req.id,
          reference: r.req.reference,
          headcountTarget: r.req.headcountTarget,
          headcountFilled: r.req.headcountFilled,
          contentApprovedAt: r.req.contentApprovedAt?.toISOString() ?? null,
          fundingApprovedAt: r.req.fundingApprovedAt?.toISOString() ?? null,
          payApprovedAt: r.req.payApprovedAt?.toISOString() ?? null,
          activeRubricVersionId: r.req.activeRubricVersionId,
          scoreSortingEnabled: r.req.scoreSortingEnabled,
        }
      : null,
    profileSourceId: r.profile.sourceId,
    questions: allQuestions
      .filter((q) => q.postingVersionId === r.version.id)
      .sort((a, b) => a.position - b.position)
      .map((q) => ({
        id: q.id,
        position: q.position,
        prompt: q.prompt,
        type: q.type,
        required: q.required,
        helpText: q.helpText,
        options: q.options,
        maxLength: q.maxLength,
        minVal: q.minVal,
        maxVal: q.maxVal,
        privateGradingGuidance: q.privateGradingGuidance,
        criterionKey: q.criterionKey,
      })),
    rubrics: r.req
      ? allRubrics
          .filter((rub) => rub.requisitionId === r.req!.id)
          .sort((a, b) => b.versionNumber - a.versionNumber)
          .map((rub) => ({
            id: rub.id,
            versionNumber: rub.versionNumber,
            status: rub.status,
            criteria: rub.criteria,
            mustHaves: rub.mustHaves,
          }))
      : [],
  }));

  return (
    <AdminShell session={session}>
      <JobsManagerClient
        initialItems={items}
        canPublish={caps.canPublish}
        canApproveRubric={caps.canApproveRubric}
        canApproveGates={caps.canApproveGates}
        canCreateFromCatalogue={caps.canEditCatalogue}
      />
    </AdminShell>
  );
}

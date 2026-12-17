import { eq } from "drizzle-orm";
import { getDb, withTransaction } from "@/db/client";
import { auditLog, profileVersions, roleProfiles, type StructuredJd } from "@/db/schema";
import { QFL_CATALOGUE_64, type RawCatalogueProfile } from "@/data/qfl-catalogue-64";
import { newId, sha256 } from "@/lib/crypto";

export interface ImportReport {
  dryRun: boolean;
  totalSubmitted: number;
  created: number;
  updated: number;
  unchanged: number;
  conflicts: { sourceId: string; title: string; existingTitle: string; reason: string }[];
  errors: { sourceId: string; message: string }[];
  publishedCount: number; // Always 0 — PRD 4.1 / A02
}

export function computeProfileContentHash(p: {
  title: string;
  department: string;
  productLine: string;
  classification: string;
  structuredJd: StructuredJd;
}): string {
  return sha256(
    JSON.stringify({
      title: p.title,
      department: p.department,
      productLine: p.productLine,
      classification: p.classification,
      structuredJd: p.structuredJd,
    })
  );
}

function buildImportFlags(p: RawCatalogueProfile): string[] {
  const flags: string[] = [];
  if (p.legacyApplyNote?.includes("hello@wicrypt.com")) {
    flags.push("legacy_email_replaced");
  }
  if (p.classification === "pos_interest") {
    flags.push("provisional_pos_role");
  }
  if (p.classification === "contracted_service") {
    flags.push("contracted_procurement_only");
  }
  if (p.classification === "expatriate") {
    flags.push("expatriate_terms_require_approval");
  }
  if (p.pdfStatusTag === "future_recruitment") {
    flags.push("future_recruitment_source_tag");
  }
  if (p.pdfStatusTag === "leadership_plan") {
    flags.push("leadership_plan_appointment_to_confirm");
  }
  if (!p.structuredJd.overview || p.structuredJd.requiredQualifications.length === 0) {
    flags.push("missing_required_sections");
  }
  return flags;
}

/**
 * Repeatable, idempotent importer for QFL's 64 recruitment profiles (A02).
 * - Never publishes openings automatically (publishedCount === 0).
 * - Detects conflicts when a profile was locally edited and incoming hash differs.
 */
export async function importCatalogueProfiles(options: {
  profiles?: RawCatalogueProfile[];
  dryRun?: boolean;
  actorId?: string | null;
  actorRole?: string;
}): Promise<ImportReport> {
  const incoming = options.profiles ?? QFL_CATALOGUE_64;
  const dryRun = Boolean(options.dryRun);

  const report: ImportReport = {
    dryRun,
    totalSubmitted: incoming.length,
    created: 0,
    updated: 0,
    unchanged: 0,
    conflicts: [],
    errors: [],
    publishedCount: 0,
  };

  const seenIds = new Set<string>();
  const validProfiles: RawCatalogueProfile[] = [];
  for (const item of incoming) {
    if (!item.sourceId || !item.title || !item.classification) {
      report.errors.push({
        sourceId: item.sourceId || "unknown",
        message: "Missing sourceId, title, or classification.",
      });
      continue;
    }
    if (seenIds.has(item.sourceId)) {
      report.errors.push({
        sourceId: item.sourceId,
        message: "Duplicate sourceId in import payload.",
      });
      continue;
    }
    seenIds.add(item.sourceId);
    validProfiles.push(item);
  }

  const db = await getDb();
  const existingRows = await db.select().from(roleProfiles);
  const existingBySourceId = new Map(existingRows.map((r) => [r.sourceId, r]));

  const actions: Array<
    | { kind: "create"; profile: RawCatalogueProfile; hash: string; flags: string[] }
    | { kind: "update"; existingId: string; profile: RawCatalogueProfile; hash: string; flags: string[] }
    | { kind: "conflict"; existingId: string; existingTitle: string; profile: RawCatalogueProfile; hash: string }
    | { kind: "unchanged" }
  > = [];

  for (const p of validProfiles) {
    const hash = computeProfileContentHash(p);
    const flags = buildImportFlags(p);
    const existing = existingBySourceId.get(p.sourceId);

    if (!existing) {
      report.created++;
      actions.push({ kind: "create", profile: p, hash, flags });
    } else if (existing.contentHash === hash && !existing.locallyEdited) {
      report.unchanged++;
      actions.push({ kind: "unchanged" });
    } else if (existing.locallyEdited) {
      report.conflicts.push({
        sourceId: p.sourceId,
        title: p.title,
        existingTitle: existing.title,
        reason: "Profile has local edits; explicit merge decision required.",
      });
      actions.push({
        kind: "conflict",
        existingId: existing.id,
        existingTitle: existing.title,
        profile: p,
        hash,
      });
    } else {
      report.updated++;
      actions.push({ kind: "update", existingId: existing.id, profile: p, hash, flags });
    }
  }

  if (dryRun) {
    return report;
  }

  await withTransaction(async (tx) => {
    for (const act of actions) {
      if (act.kind === "unchanged") continue;

      if (act.kind === "create") {
        const id = newId("prof");
        await tx.insert(roleProfiles).values({
          id,
          sourceId: act.profile.sourceId,
          batch: act.profile.batch,
          batchLabel: act.profile.batchLabel,
          sourcePages: act.profile.sourcePages,
          sourceRevision: act.profile.sourceRevision,
          classification: act.profile.classification,
          title: act.profile.title,
          department: act.profile.department,
          productLine: act.profile.productLine,
          location: act.profile.location,
          workPattern: act.profile.workPattern,
          workArrangement: act.profile.workArrangement,
          reportsTo: act.profile.reportsTo,
          engagement: act.profile.engagement,
          structuredJd: act.profile.structuredJd,
          legacyApplyNote: act.profile.legacyApplyNote ?? null,
          importFlags: act.flags,
          reviewStatus: act.flags.includes("missing_required_sections") ? "needs_review" : "reviewed",
          locallyEdited: false,
          contentHash: act.hash,
        });

        await tx.insert(profileVersions).values({
          id: newId("pver"),
          profileId: id,
          versionNumber: 1,
          sourceRevision: act.profile.sourceRevision,
          title: act.profile.title,
          structuredJd: act.profile.structuredJd,
          contentHash: act.hash,
          createdBy: options.actorId ?? null,
        });
      } else if (act.kind === "update") {
        await tx
          .update(roleProfiles)
          .set({
            batch: act.profile.batch,
            batchLabel: act.profile.batchLabel,
            sourcePages: act.profile.sourcePages,
            sourceRevision: act.profile.sourceRevision,
            classification: act.profile.classification,
            title: act.profile.title,
            department: act.profile.department,
            productLine: act.profile.productLine,
            location: act.profile.location,
            workPattern: act.profile.workPattern,
            reportsTo: act.profile.reportsTo,
            engagement: act.profile.engagement,
            structuredJd: act.profile.structuredJd,
            importFlags: act.flags,
            contentHash: act.hash,
            updatedAt: new Date(),
          })
          .where(eq(roleProfiles.id, act.existingId));

        const existingVersions = await tx
          .select({ v: profileVersions.versionNumber })
          .from(profileVersions)
          .where(eq(profileVersions.profileId, act.existingId));
        const nextVer = Math.max(0, ...existingVersions.map((x) => x.v)) + 1;

        await tx.insert(profileVersions).values({
          id: newId("pver"),
          profileId: act.existingId,
          versionNumber: nextVer,
          sourceRevision: act.profile.sourceRevision,
          title: act.profile.title,
          structuredJd: act.profile.structuredJd,
          contentHash: act.hash,
          createdBy: options.actorId ?? null,
        });
      } else if (act.kind === "conflict") {
        await tx
          .update(roleProfiles)
          .set({
            reviewStatus: "conflict_pending",
            pendingImportDiff: {
              incomingTitle: act.profile.title,
              incomingDepartment: act.profile.department,
              incomingProductLine: act.profile.productLine,
              incomingRevision: act.profile.sourceRevision,
              incomingStructuredJd: act.profile.structuredJd,
              incomingHash: act.hash,
              detectedAt: new Date().toISOString(),
            },
            updatedAt: new Date(),
          })
          .where(eq(roleProfiles.id, act.existingId));
      }
    }

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: options.actorId ?? null,
      actorRole: options.actorRole ?? "system",
      action: "catalogue:import",
      entityType: "catalogue",
      entityId: "qfl-64-pack",
      metadata: {
        created: report.created,
        updated: report.updated,
        unchanged: report.unchanged,
        conflicts: report.conflicts.length,
        errors: report.errors.length,
      },
    });
  });

  return report;
}

export async function updateLocalProfile(options: {
  profileId: string;
  title?: string;
  department?: string;
  productLine?: string;
  structuredJd?: StructuredJd;
  privateImportNotes?: string;
  actorId: string;
  actorRole: string;
}) {
  return withTransaction(async (tx) => {
    const rows = await tx
      .select()
      .from(roleProfiles)
      .where(eq(roleProfiles.id, options.profileId))
      .limit(1);
    const existing = rows[0];
    if (!existing) throw new Error("Profile not found");

    const nextTitle = options.title ?? existing.title;
    const nextDept = options.department ?? existing.department;
    const nextProd = options.productLine ?? existing.productLine;
    const nextJd = options.structuredJd ?? existing.structuredJd;
    const nextHash = computeProfileContentHash({
      title: nextTitle,
      department: nextDept,
      productLine: nextProd,
      classification: existing.classification,
      structuredJd: nextJd,
    });

    await tx
      .update(roleProfiles)
      .set({
        title: nextTitle,
        department: nextDept,
        productLine: nextProd,
        structuredJd: nextJd,
        privateImportNotes: options.privateImportNotes ?? existing.privateImportNotes,
        locallyEdited: true,
        contentHash: nextHash,
        updatedAt: new Date(),
      })
      .where(eq(roleProfiles.id, options.profileId));

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: options.actorId,
      actorRole: options.actorRole,
      action: "profile:edit",
      entityType: "role_profile",
      entityId: options.profileId,
      metadata: { sourceId: existing.sourceId },
    });

    const updated = await tx
      .select()
      .from(roleProfiles)
      .where(eq(roleProfiles.id, options.profileId))
      .limit(1);
    return updated[0];
  });
}

export async function resolveProfileConflict(options: {
  profileId: string;
  strategy: "accept_incoming" | "keep_local";
  actorId: string;
  actorRole: string;
}) {
  return withTransaction(async (tx) => {
    const rows = await tx
      .select()
      .from(roleProfiles)
      .where(eq(roleProfiles.id, options.profileId))
      .limit(1);
    const existing = rows[0];
    if (!existing) throw new Error("Profile not found");
    if (!existing.pendingImportDiff) throw new Error("No pending import conflict on this profile");

    const diff = existing.pendingImportDiff as {
      incomingTitle: string;
      incomingDepartment: string;
      incomingProductLine: string;
      incomingRevision: string;
      incomingStructuredJd: StructuredJd;
      incomingHash: string;
    };

    if (options.strategy === "accept_incoming") {
      await tx
        .update(roleProfiles)
        .set({
          title: diff.incomingTitle,
          department: diff.incomingDepartment,
          productLine: diff.incomingProductLine,
          sourceRevision: diff.incomingRevision,
          structuredJd: diff.incomingStructuredJd,
          contentHash: diff.incomingHash,
          locallyEdited: false,
          reviewStatus: "reviewed",
          pendingImportDiff: null,
          updatedAt: new Date(),
        })
        .where(eq(roleProfiles.id, options.profileId));
    } else {
      await tx
        .update(roleProfiles)
        .set({
          reviewStatus: "reviewed",
          pendingImportDiff: null,
          updatedAt: new Date(),
        })
        .where(eq(roleProfiles.id, options.profileId));
    }

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: options.actorId,
      actorRole: options.actorRole,
      action: `profile:conflict_${options.strategy}`,
      entityType: "role_profile",
      entityId: options.profileId,
      metadata: { sourceId: existing.sourceId },
    });
  });
}


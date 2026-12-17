import { eq } from "drizzle-orm";
import { closeDb, getDb } from "./client";
import {
  postings,
  questions,
  requisitionAssignments,
  roleProfiles,
  systemSettings,
  users,
} from "./schema";
import { hashPassword, newId } from "@/lib/crypto";
import { importCatalogueProfiles } from "@/services/catalogue-service";
import {
  approveRequisitionGates,
  createRequisitionAndPostingFromProfile,
  saveAndApproveRubric,
  transitionPostingState,
} from "@/services/jobs-service";
import {
  createSubmissionAttempt,
  submitApplicationOrInterest,
  uploadAttemptDocument,
} from "@/services/intake-service";
import { draftRubricFromProfile } from "@/lib/ai/evaluator";
import { buildMinimalPdfBuffer } from "@/lib/pdf-factory";
import { processOutboxBatch } from "@/services/worker-service";
import type { StaffSession } from "@/lib/auth";

export async function runDemoSeed() {
  process.env.AUTO_RUN_WORKER = "false";
  const db = await getDb();

  // 1. Import all 64 QFL profiles (0 auto-published)
  const importReport = await importCatalogueProfiles({ dryRun: false, actorRole: "seed" });
  console.log(`Catalogue synced: ${importReport.created} created, ${importReport.unchanged} unchanged.`);

  // 2. Default system settings
  const defaultSettings: [string, unknown][] = [
    ["privacy_notice_version", "2026-12-15-v1"],
    ["retention_months_application", 12],
    ["retention_months_interest", 12],
    ["ai_monthly_budget_cents", 50000],
    ["ai_per_app_token_limit", 12000],
    ["vendor_brief_public_enabled", false],
    ["support_email", "careers-support@quantumforgelabs.com"],
  ];
  for (const [key, value] of defaultSettings) {
    await db
      .insert(systemSettings)
      .values({ key, value })
      .onConflictDoNothing();
  }

  // 3. Seed staff accounts (idempotent by email)
  const staffDefs = [
    {
      email: "admin@quantumforgelabs.com",
      name: "Chinedu Okafor (Admin)",
      role: "admin" as const,
      password: "QflAdmin2026!",
      canPublish: true,
      canDecide: true,
      canExport: true,
      canViewCv: true,
      canApproveRubric: true,
      allRequisitionsAccess: true,
    },
    {
      email: "recruiter@quantumforgelabs.com",
      name: "Adaeze Nwosu (Recruiter)",
      role: "recruiter" as const,
      password: "QflRecruit2026!",
      canPublish: true,
      canDecide: true,
      canExport: true,
      canViewCv: true,
      canApproveRubric: true,
      allRequisitionsAccess: true,
    },
    {
      email: "hiring@quantumforgelabs.com",
      name: "Ibrahim Musa (Hiring Manager)",
      role: "hiring_manager" as const,
      password: "QflHiring2026!",
      canPublish: false,
      canDecide: false,
      canExport: false,
      canViewCv: true,
      canApproveRubric: true,
      allRequisitionsAccess: false,
    },
    {
      email: "reviewer@quantumforgelabs.com",
      name: "Ngozi Eze (Reviewer)",
      role: "reviewer" as const,
      password: "QflReview2026!",
      canPublish: false,
      canDecide: false,
      canExport: false,
      canViewCv: false,
      canApproveRubric: false,
      allRequisitionsAccess: false,
    },
  ];

  const userIds: Record<string, string> = {};
  for (const s of staffDefs) {
    const existing = await db.select().from(users).where(eq(users.email, s.email)).limit(1);
    if (existing[0]) {
      userIds[s.role] = existing[0].id;
    } else {
      const id = newId("usr");
      await db.insert(users).values({
        id,
        email: s.email,
        name: s.name,
        role: s.role,
        passwordHash: hashPassword(s.password),
        canPublish: s.canPublish,
        canDecide: s.canDecide,
        canExport: s.canExport,
        canViewCv: s.canViewCv,
        canApproveRubric: s.canApproveRubric,
        allRequisitionsAccess: s.allRequisitionsAccess,
        isActive: true,
      });
      userIds[s.role] = id;
    }
  }

  const adminSession: StaffSession = {
    sessionId: "seed",
    userId: userIds.admin,
    email: "admin@quantumforgelabs.com",
    name: "Chinedu Okafor (Admin)",
    role: "admin",
    canPublish: true,
    canDecide: true,
    canExport: true,
    canViewCv: true,
    canApproveRubric: true,
    allRequisitionsAccess: true,
    mfaVerified: true,
  };

  // Check if demo postings already exist
  const existingPostings = await db.select().from(postings);
  if (existingPostings.length > 0) {
    console.log(`Demo postings already present (${existingPostings.length}). Skipping duplicate demo seed.`);
    return;
  }

  const allProfiles = await db.select().from(roleProfiles);
  const bySource = new Map(allProfiles.map((p) => [p.sourceId, p]));

  const publishDemoRole = async (opts: {
    sourceId: string;
    slug: string;
    headcountTarget?: number;
    budgetRef?: string;
    daysOpen?: number;
  }) => {
    const prof = bySource.get(opts.sourceId);
    if (!prof) throw new Error(`Missing profile ${opts.sourceId}`);
    const created = await createRequisitionAndPostingFromProfile({
      profileId: prof.id,
      headcountTarget: opts.headcountTarget ?? 1,
      budgetApprovalRef: opts.budgetRef,
      slug: opts.slug,
      actor: adminSession,
    });

    if (created.requisitionId) {
      await approveRequisitionGates({
        requisitionId: created.requisitionId,
        gates: ["content", "funding", "pay"],
        budgetApprovalRef: opts.budgetRef || `BUD-2026-${opts.sourceId}`,
        actor: adminSession,
      });

      const rubricDraft = draftRubricFromProfile(prof);
      await saveAndApproveRubric({
        requisitionId: created.requisitionId,
        mustHaves: rubricDraft.mustHaves,
        criteria: rubricDraft.criteria,
        changeSummary: "Approved initial launch rubric",
        approve: true,
        actor: adminSession,
      });
    }

    const closesAt = new Date(Date.now() + (opts.daysOpen ?? 30) * 24 * 60 * 60 * 1000);
    await transitionPostingState({
      postingId: created.postingId,
      action: "publish",
      opensAt: new Date(Date.now() - 60_000),
      closesAt,
      actor: adminSession,
    });

    return created;
  };

  // 4. Publish 4 Employment Roles + 2 POS Expression of Interest Campaigns
  const p001 = await publishDemoRole({
    sourceId: "QFL-001",
    slug: "head-of-factory-operations",
    headcountTarget: 1,
    budgetRef: "CAPEX-SMT-2026-01",
  });
  const p010 = await publishDemoRole({
    sourceId: "QFL-010",
    slug: "bu-sales-lead-telecom-enterprise",
    headcountTarget: 1,
    budgetRef: "COM-TEL-2026-04",
  });
  await publishDemoRole({
    sourceId: "QFL-007",
    slug: "quality-manager",
    headcountTarget: 1,
    budgetRef: "QA-2026-02",
  });
  const p023 = await publishDemoRole({
    sourceId: "QFL-023",
    slug: "led-production-operator",
    headcountTarget: 12,
    budgetRef: "MFG-LED-2026-12",
  });
  const p058 = await publishDemoRole({
    sourceId: "QFL-058",
    slug: "pos-business-unit-sales-lead",
    daysOpen: 45,
  });
  await publishDemoRole({
    sourceId: "QFL-061",
    slug: "terminal-fleet-platform-engineer",
    daysOpen: 45,
  });

  // Assign Hiring Manager to QFL-010 & QFL-001; Reviewer (no CV) to QFL-010 only
  if (p010.requisitionId && p001.requisitionId) {
    await db.insert(requisitionAssignments).values([
      {
        id: newId("rass"),
        userId: userIds.hiring_manager,
        requisitionId: p010.requisitionId,
        accessLevel: "hiring_manager",
        canViewCv: true,
      },
      {
        id: newId("rass"),
        userId: userIds.hiring_manager,
        requisitionId: p001.requisitionId,
        accessLevel: "hiring_manager",
        canViewCv: true,
      },
      {
        id: newId("rass"),
        userId: userIds.reviewer,
        requisitionId: p010.requisitionId,
        accessLevel: "reviewer",
        canViewCv: false,
      },
    ]);
  }

  // 5. Submit 4 realistic synthetic candidates + 1 POS interest registrant
  const q010 = (await db.select().from(questions).where(eq(questions.postingVersionId, p010.postingVersionId)))[0];
  const q023 = (await db.select().from(questions).where(eq(questions.postingVersionId, p023.postingVersionId)))[0];
  const q058 = (await db.select().from(questions).where(eq(questions.postingVersionId, p058.postingVersionId)))[0];

  const submitSynthetic = async (cfg: {
    postingId: string;
    postingVersionId: string;
    intakeType: "application" | "interest";
    questionId: string;
    fullName: string;
    email: string;
    phone: string;
    city: string;
    shortNote: string;
    answerText: string;
    cvLines: string[];
    aiOptOut?: boolean;
    links?: { linkedin?: string; portfolio?: string };
  }) => {
    const att = await createSubmissionAttempt({
      postingId: cfg.postingId,
      postingVersionId: cfg.postingVersionId,
    });
    const pdf = buildMinimalPdfBuffer(cfg.cvLines);
    const doc = await uploadAttemptDocument({
      attemptId: att.attemptId,
      attemptToken: att.attemptToken,
      buffer: pdf,
      filename: `${cfg.fullName.toLowerCase().replace(/\s+/g, "-")}-cv.pdf`,
      declaredMime: "application/pdf",
    });
    await submitApplicationOrInterest({
      expectedIntakeType: cfg.intakeType,
      postingId: cfg.postingId,
      postingVersionId: cfg.postingVersionId,
      attemptId: att.attemptId,
      attemptToken: att.attemptToken,
      idempotencyKey: `seed-${cfg.email}-${cfg.postingId}`,
      documentId: doc.documentId,
      fullName: cfg.fullName,
      email: cfg.email,
      phone: cfg.phone,
      city: cfg.city,
      country: "Nigeria",
      availability: {
        startDate: "30 days notice",
        canWorkOnSiteEnugu: cfg.city === "Enugu" ? "yes" : "relocating",
        canTravelOrShift: "yes",
      },
      shortNote: cfg.shortNote,
      links: cfg.links || {},
      answers: { [cfg.questionId]: cfg.answerText },
      referees:
        cfg.intakeType === "application"
          ? [
              {
                name: "Dr. Emeka Obi",
                relationship: "Former Commercial Director",
                email: "emeka.obi@example.test",
                permissionGranted: true,
              },
            ]
          : undefined,
      noticeVersion: "2026-12-15-v1",
      noticeAcknowledged: true,
      provisionalAcknowledged: cfg.intakeType === "interest",
      aiOptOut: cfg.aiOptOut,
      sourceAttribution: { utmSource: "direct" },
    });
  };

  // Candidate 1: Strong Fit for QFL-010 (BU Sales Lead, Telecom & Enterprise)
  await submitSynthetic({
    postingId: p010.postingId,
    postingVersionId: p010.postingVersionId,
    intakeType: "application",
    questionId: q010.id,
    fullName: "Tunde Adebayo",
    email: "tunde.adebayo@example.test",
    phone: "+2348031112201",
    city: "Lagos",
    shortNote:
      "11 years in telecom hardware B2B sales across Nigeria and West Africa. Closed 4G/5G CPE and router contracts with mobile operators and enterprise ISPs, managing pricing margin, pilot acceptance and 98% collections.",
    answerText:
      "Deal 1: Led $1.4M 4G/5G CPE and Wi-Fi access point tender for a Tier-1 Nigerian mobile operator across 4 technical trial phases, achieving formal customer acceptance sign-off and 100% cleared invoice payment within 45 days. Deal 2: Owned enterprise router hardware supply contract with regional ISP worth ₦420M gross margin 28%, managing credit deposit and repeat quarterly forecast expansion.",
    cvLines: [
      "Tunde Adebayo — Senior Telecom & Enterprise Hardware Sales Leader",
      "11 years of experience in B2B telecom hardware sales, operator tenders and strategic accounts.",
      "Head of Enterprise Networking Sales at WestNet Hardware (2020-2026)",
      "Led 4G/5G CPE, router and Wi-Fi access point hardware deals with mobile operators and ISPs.",
      "Owned pricing tiers, margin negotiation, credit clearance and verified invoice collections (98% on-time).",
      "Managed multi-stakeholder technical trials, pilot acceptance criteria and customer sign-off across 14 deployments.",
      "Built CRM forecast discipline and repeat order expansion growing annual quota by 42%.",
      "Education: B.Eng Electrical & Electronics Engineering, MBA Commercial Strategy.",
    ],
    links: { linkedin: "https://linkedin.com/in/tunde-adebayo-demo" },
  });

  // Candidate 2: Partial / Needs Review for QFL-010
  await submitSynthetic({
    postingId: p010.postingId,
    postingVersionId: p010.postingVersionId,
    intakeType: "application",
    questionId: q010.id,
    fullName: "Kemi Balogun",
    email: "kemi.balogun@example.test",
    phone: "+2348031112202",
    city: "Abuja",
    shortNote:
      "8 years in B2B software and enterprise account management across public agencies and financial institutions in Abuja and Lagos.",
    answerText:
      "Managed software subscription renewals for two commercial banks, coordinating stakeholder demos and contract renewals with procurement.",
    cvLines: [
      "Kemi Balogun — Enterprise Account Manager",
      "8 years of experience in B2B enterprise SaaS sales and account management.",
      "Senior Account Manager at CloudServe Nigeria (2021-2026)",
      "Managed enterprise procurement RFP responses and renewal forecasts in CRM.",
      "Education: B.Sc Business Administration.",
    ],
  });

  // Candidate 3: AI Opt-out (Manual Only) for QFL-023 (LED Production Operator)
  await submitSynthetic({
    postingId: p023.postingId,
    postingVersionId: p023.postingVersionId,
    intakeType: "application",
    questionId: q023.id,
    fullName: "Chisom Ugwu",
    email: "chisom.ugwu@example.test",
    phone: "+2348031112203",
    city: "Enugu",
    shortNote:
      "3 years in electrical assembly and quality checks in Enugu. Experienced with work instructions, wattage verification and accurate shift handover lot counts.",
    answerText:
      "I would immediately stop assembling, quarantine the 10W labels and any affected bulbs into the hold bin, notify the LED Production Supervisor, and never improvise or mix wattages.",
    cvLines: [
      "Chisom Ugwu — Electrical Assembly Technician (Enugu)",
      "3 years of experience in electrical assembly and shift production inspection.",
      "Followed written work instructions, verified wattage labels and recorded shift lot counts.",
      "Education: National Diploma in Electrical/Electronic Engineering.",
    ],
    aiOptOut: true,
  });

  // Candidate 4: POS Expression of Interest for QFL-058
  await submitSynthetic({
    postingId: p058.postingId,
    postingVersionId: p058.postingVersionId,
    intakeType: "interest",
    questionId: q058.id,
    fullName: "Femi Adesina",
    email: "femi.adesina@example.test",
    phone: "+2348031112204",
    city: "Enugu",
    shortNote:
      "9 years leading POS terminal rollouts and acquirer partnerships across Nigerian Tier-1 banks and super-agent networks.",
    answerText:
      "Led a 15,000-terminal Android POS pilot with a Nigerian acquiring bank that converted into a 3-year supply cohort with 99% verified settlement collections.",
    cvLines: [
      "Femi Adesina — POS & Payment Hardware Commercial Lead",
      "9 years of experience selling POS terminals and acquiring hardware to banks and agent networks.",
      "Managed EMV/PCI partner sign-off pilots and multi-site terminal rollouts.",
      "Education: B.Sc Computer Science.",
    ],
  });

  // 6. Drain outbox (scan -> evaluate -> send emails)
  for (let i = 0; i < 6; i++) {
    const res = await processOutboxBatch(30);
    if (res.processed === 0) break;
  }

  console.log("Demo seed complete! Staff credentials:");
  console.log("  Admin:     admin@quantumforgelabs.com / QflAdmin2026!");
  console.log("  Recruiter: recruiter@quantumforgelabs.com / QflRecruit2026!");
  console.log("  HiringMgr: hiring@quantumforgelabs.com / QflHiring2026!");
  console.log("  Reviewer:  reviewer@quantumforgelabs.com / QflReview2026!");
}

if (require.main === module) {
  runDemoSeed()
    .then(() => closeDb())
    .catch((err) => {
      console.error("Demo seed failed:", err);
      process.exit(1);
    });
}


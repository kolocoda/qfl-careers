import type { StaffSession } from "./auth";

/**
 * Single source of truth for which admin navigation items, pages, search scopes,
 * KPI cards, and mutation controls a staff user is allowed to use and therefore see.
 *
 * UI components use this so users never see links, tabs, cards, or action buttons
 * that lead to access-denied screens or 403 responses. Server routes and pages
 * continue to enforce the exact same checks as defense in depth.
 */
export interface AdminCapabilities {
  canViewOverview: boolean;
  canViewCatalogue: boolean;
  canEditCatalogue: boolean;
  canViewJobs: boolean;
  canApproveGates: boolean;
  canPublish: boolean;
  canApproveRubric: boolean;
  canViewApplications: boolean;
  canDecide: boolean;
  canAddNotes: boolean;
  canExport: boolean;
  canViewCv: boolean;
  canViewPosInterest: boolean;
  canUseIntelligence: boolean;
  canViewAllIntelligence: boolean;
  canManageAiModels: boolean;
  canViewAllAiUsage: boolean;
  canViewCommunications: boolean;
  canViewReports: boolean;
  canViewPipeline: boolean;
  canViewSettings: boolean;
}

export function getAdminCapabilities(session: StaffSession): AdminCapabilities {
  const isAdmin = session.role === "admin";
  const isRecruiter = session.role === "recruiter";
  const isHrOps = isAdmin || isRecruiter;

  return {
    canViewOverview: true,
    canViewCatalogue: true,
    // Matches POST /api/v1/admin/jobs, PATCH /api/v1/admin/profiles, POST /api/v1/admin/imports
    canEditCatalogue: isHrOps,
    canViewJobs: true,
    // Matches POST /api/v1/admin/jobs/[id]/transition (approve_gates)
    canApproveGates: isHrOps,
    canPublish: isAdmin || Boolean(session.canPublish),
    canApproveRubric: isAdmin || Boolean(session.canApproveRubric),
    canViewApplications: true,
    canDecide: isAdmin || Boolean(session.canDecide),
    // Matches addApplicationNote (Reviewers have read-only access)
    canAddNotes: session.role !== "reviewer",
    canExport: isAdmin || Boolean(session.canExport),
    canViewCv: isAdmin || Boolean(session.canViewCv),
    // Matches verifyPermission(requisitionId: null) & listApplicationsForStaff(intakeType: "interest")
    canViewPosInterest: isAdmin || Boolean(session.allRequisitionsAccess),
    canUseIntelligence: isAdmin || session.canUseIntelligence !== false,
    canViewAllIntelligence: isAdmin || Boolean(session.canViewAllIntelligence),
    canManageAiModels: isAdmin || Boolean(session.canManageAiModels),
    canViewAllAiUsage: isAdmin || Boolean(session.canViewAllAiUsage),
    // Matches /admin/communications SSR gate
    canViewCommunications: isHrOps,
    canViewReports: true,
    // Matches /admin/pipeline SSR gate & /api/v1/admin/ops
    canViewPipeline: isHrOps,
    // Matches /admin/settings SSR gate
    canViewSettings: isAdmin,
  };
}

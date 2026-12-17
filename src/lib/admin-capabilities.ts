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
  canViewAegis: boolean;
  canManageAegis: boolean;
  canViewStaffActivity: boolean;
  canViewSettings: boolean;
}

export function getAdminCapabilities(session: StaffSession): AdminCapabilities {
  const isAdmin = session.role === "admin";
  const isRecruiter = session.role === "recruiter";
  const isHrOps = isAdmin || isRecruiter;

  return {
    canViewOverview: true,
    canViewCatalogue: true,
    canEditCatalogue: isHrOps,
    canViewJobs: true,
    canApproveGates: isHrOps,
    canPublish: isAdmin || Boolean(session.canPublish),
    canApproveRubric: isAdmin || Boolean(session.canApproveRubric),
    canViewApplications: true,
    canDecide: isAdmin || Boolean(session.canDecide),
    canAddNotes: session.role !== "reviewer",
    canExport: isAdmin || Boolean(session.canExport),
    canViewCv: isAdmin || Boolean(session.canViewCv),
    canViewPosInterest: isAdmin || Boolean(session.allRequisitionsAccess),
    canUseIntelligence: isAdmin || session.canUseIntelligence !== false,
    canViewAllIntelligence: isAdmin || Boolean(session.canViewAllIntelligence),
    canManageAiModels: isAdmin || Boolean(session.canManageAiModels),
    canViewAllAiUsage: isAdmin || Boolean(session.canViewAllAiUsage),
    canViewCommunications: isHrOps,
    canViewReports: true,
    canViewPipeline: isHrOps,
    // AEGIS Security: strictly gated by aegis:view / aegis:manage (Admin only by default; never visible to Recruiters)
    canViewAegis: isAdmin || Boolean(session.canViewAegis),
    canManageAegis: isAdmin || Boolean(session.canManageAegis),
    // Staff Activity audit trail: strictly Super Admin only
    canViewStaffActivity: isAdmin,
    canViewSettings: isAdmin,
  };
}

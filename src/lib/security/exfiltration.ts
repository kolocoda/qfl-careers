import type { StaffSession } from "@/lib/auth";
import { emitSecurityEvent } from "@/services/security-events-service";

const CV_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const CV_ABNORMAL_THRESHOLD = Number(process.env.AEGIS_CV_EXFIL_THRESHOLD || 15);

const cvDownloadTracker = new Map<string, number[]>();

function isOffHoursWat(date = new Date()): boolean {
  // Africa/Lagos is fixed UTC+1 (no DST)
  const watHour = (date.getUTCHours() + 1) % 24;
  return watHour >= 0 && watHour < 5;
}

/**
 * Monitors per-user CV download velocity and off-hours spikes (Phase 4 Data Exfiltration).
 */
export function trackCvDownloadExfiltration(
  session: StaffSession,
  documentId: string,
  ip: string
): { flagged: boolean; count10m: number } {
  const now = Date.now();
  const cutoff = now - CV_WINDOW_MS;
  const list = (cvDownloadTracker.get(session.userId) || []).filter((t) => t > cutoff);
  list.push(now);
  cvDownloadTracker.set(session.userId, list);

  const count10m = list.length;
  const offHours = isOffHoursWat(new Date(now));
  const threshold = offHours ? Math.max(5, Math.floor(CV_ABNORMAL_THRESHOLD / 2)) : CV_ABNORMAL_THRESHOLD;

  if (count10m >= threshold) {
    emitSecurityEvent({
      type: "data_exfiltration_suspected",
      severity: count10m >= threshold * 2 ? "critical" : "high",
      ip,
      userId: session.userId,
      sessionId: session.sessionId,
      method: "GET",
      path: `/api/v1/pro-admin/documents/${documentId}/download`,
      matchedRule: offHours ? "off_hours_bulk_cv_download" : "high_volume_cv_download",
      payloadExcerpt: `user=${session.role} downloads_10m=${count10m} off_hours_wat=${offHours}`,
    });
    return { flagged: true, count10m };
  }

  return { flagged: false, count10m };
}

export function trackBulkExportExfiltration(session: StaffSession, ip: string, rowCount: number): void {
  const offHours = isOffHoursWat();
  if (offHours || rowCount >= 500) {
    emitSecurityEvent({
      type: "data_exfiltration_suspected",
      severity: rowCount >= 1000 ? "high" : "medium",
      ip,
      userId: session.userId,
      sessionId: session.sessionId,
      method: "GET",
      path: "/api/v1/pro-admin/exports",
      matchedRule: offHours ? "off_hours_csv_export" : "large_csv_export",
      payloadExcerpt: `rows=${rowCount} off_hours_wat=${offHours}`,
    });
  }
}

export function resetExfiltrationTrackers(): void {
  cvDownloadTracker.clear();
}

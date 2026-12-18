import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { applications, documents } from "@/db/schema";
import { requireStaffRequest, verifyPermission } from "@/lib/auth";
import { getPrivateObject } from "@/lib/storage";
import { MIME_PDF, sanitizeFilename } from "@/lib/documents";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { trackCvDownloadExfiltration } from "@/lib/security/exfiltration";
import { recordChainedAuditLog } from "@/services/security-events-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Authorised private CV download endpoint (Phase 2.5 & Phase 4).
 * Enforces session, requisition assignment, canViewCv, scanStatus === 'clean', deletedAt IS NULL,
 * exfiltration velocity checks, hash-chained audit trail, and sandboxed PDF headers.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const ip = getClientIp(req);
  const ua = req.headers.get("user-agent");
  try {
    const { id: documentId } = await context.params;
    const { session } = await requireStaffRequest(req, {}, "document:download");

    const rl = checkRateLimit(`cv_dl:${session.userId}`, 30, 60_000, {
      ip,
      userId: session.userId,
      path: req.nextUrl.pathname,
      method: "GET",
    });
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many CV download requests. Please wait." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const db = await getDb();
    const docRows = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, documentId), isNull(documents.deletedAt)))
      .limit(1);
    const doc = docRows[0];
    if (!doc || !doc.applicationId) {
      return jsonOk({ error: { code: "NOT_FOUND", message: "Document not available." } }, 404);
    }

    const appRows = await db
      .select()
      .from(applications)
      .where(and(eq(applications.id, doc.applicationId), isNull(applications.deletedAt)))
      .limit(1);
    const app = appRows[0];
    if (!app) {
      return jsonOk({ error: { code: "NOT_FOUND", message: "Associated application not found." } }, 404);
    }

    await verifyPermission(
      session,
      { requireViewCv: true, requisitionId: app.requisitionId },
      "document:download",
      { ip, path: req.nextUrl.pathname, method: "GET" }
    );

    if (doc.scanStatus !== "clean") {
      return jsonOk(
        {
          error: {
            code: "DOCUMENT_RESTRICTED",
            message: `Document is ${doc.scanStatus} and cannot be downloaded.`,
          },
        },
        403
      );
    }

    const buffer = await getPrivateObject(doc.storageKey);
    if (!buffer) {
      return jsonOk({ error: { code: "NOT_FOUND", message: "Stored file missing." } }, 404);
    }

    trackCvDownloadExfiltration(session, doc.id, ip);

    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: "document:download",
      entityType: "document",
      entityId: doc.id,
      metadata: { applicationId: app.id, sizeBytes: doc.sizeBytes, cdrApplied: doc.cdrApplied },
      ipAddress: ip,
      userAgent: ua,
    });

    const safeName = sanitizeFilename(doc.originalFilename).replace(/\.[^.]+$/, "") + ".pdf";
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": MIME_PDF,
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  } catch (err) {
    return handleApiError(err, req);
  }
}

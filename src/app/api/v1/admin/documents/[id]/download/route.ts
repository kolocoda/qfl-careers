import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { applications, auditLog, documents } from "@/db/schema";
import { requireStaffRequest, verifyPermission } from "@/lib/auth";
import { getPrivateObject } from "@/lib/storage";
import { sanitizeFilename } from "@/lib/documents";
import { newId } from "@/lib/crypto";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Authorised private CV download endpoint (PRD 12.2, 13.2 & A05, A10, EGM #6).
 * Enforces session, requisition assignment, canViewCv, scanStatus === 'clean', deletedAt IS NULL,
 * logs access in audit_log, and returns sandboxed no-store attachment headers.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: documentId } = await context.params;
    const { session } = await requireStaffRequest(req, {}, "document:download");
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
      "document:download"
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

    await db.insert(auditLog).values({
      id: newId("aud"),
      actorId: session.userId,
      actorRole: session.role,
      action: "document:download",
      entityType: "document",
      entityId: doc.id,
      metadata: { applicationId: app.id, sizeBytes: doc.sizeBytes },
    });

    const safeName = sanitizeFilename(doc.originalFilename);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": doc.detectedMime,
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}


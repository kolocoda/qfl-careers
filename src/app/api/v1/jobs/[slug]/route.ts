import { NextRequest } from "next/server";
import { getPublicPostingBySlug } from "@/services/jobs-service";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const data = await getPublicPostingBySlug(slug);
    if (!data) {
      return jsonOk(
        { error: { code: "NOT_FOUND", message: "This posting is not available." } },
        404
      );
    }
    return jsonOk(data);
  } catch (err) {
    return handleApiError(err);
  }
}


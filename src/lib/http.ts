import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthError } from "./auth";
import { DocumentValidationError } from "./documents";
import { DomainError } from "@/services/jobs-service";
import { newId } from "./crypto";

export function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "127.0.0.1";
}

export function jsonOk<T>(data: T, status = 200, headers?: Record<string, string>) {
  return NextResponse.json(data, {
    status,
    headers: {
      "X-Request-Id": newId("req"),
      ...headers,
    },
  });
}

export function handleApiError(err: unknown) {
  const requestId = newId("req");

  if (err instanceof AuthError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message, requestId } },
      { status: err.status }
    );
  }
  if (err instanceof DocumentValidationError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message, requestId } },
      { status: err.status }
    );
  }
  if (err instanceof DomainError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message, fields: err.details, requestId } },
      { status: err.status }
    );
  }
  if (err instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const issue of err.issues) {
      fields[issue.path.join(".") || "body"] = issue.message;
    }
    return NextResponse.json(
      { error: { code: "VALIDATION_FAILED", message: "Invalid request payload.", fields, requestId } },
      { status: 422 }
    );
  }

  console.error(`[API ERROR ${requestId}]`, err instanceof Error ? err.message : "Unknown error");
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred.", requestId } },
    { status: 500 }
  );
}


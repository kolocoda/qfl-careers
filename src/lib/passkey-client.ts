"use client";

import { startAuthentication, startRegistration } from "@simplewebauthn/browser";

export async function staffAuth(body: object, path = "passkey") {
  const response = await fetch("/api/v1/pro-admin/auth/" + path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || "Unable to verify your account.");
  return data;
}

export async function verifyStaffPasskey(purpose: "register" | "login" | "stepup") {
  if (!window.isSecureContext || !window.PublicKeyCredential) {
    throw new Error("Use a passkey-compatible browser over HTTPS or localhost.");
  }
  const optionsJSON = await staffAuth({ action: "options", purpose });
  try {
    const credential = purpose === "register"
      ? await startRegistration({ optionsJSON })
      : await startAuthentication({ optionsJSON });
    return await staffAuth({ action: "verify", purpose, credential });
  } catch (error) {
    if (error instanceof Error && error.name === "NotAllowedError") {
      throw new Error("Passkey request cancelled or unavailable. Please try again or contact your administrator.");
    }
    throw error;
  }
}

// Only retry a request explicitly rejected by the pre-mutation passkey guard.
export async function staffFetch(url: string, init: RequestInit) {
  const response = await fetch(url, init);
  if (response.status !== 403 || (await response.clone().json().catch(() => null))?.error?.code !== "STEPUP_REQUIRED") return response;
  await verifyStaffPasskey("stepup");
  return fetch(url, init);
}

export async function downloadStaffExport(url: string) {
  const response = await staffFetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("Export failed. Check your permissions and try again.");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await response.blob());
  link.download = response.headers.get("Content-Disposition")?.match(/filename="?([\w.-]+)/)?.[1] || "export.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export async function enrollAdditionalPasskey(label?: string) {
  if (!window.isSecureContext || !window.PublicKeyCredential) {
    throw new Error("Use a passkey-compatible browser over HTTPS or localhost.");
  }
  const optRes = await staffFetch("/api/v1/pro-admin/profile/passkeys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "options" }),
  });
  const optionsJSON = await optRes.json();
  if (!optRes.ok) {
    throw new Error(optionsJSON?.error?.message || "Unable to start passkey registration.");
  }

  try {
    const credential = await startRegistration({ optionsJSON });
    const verifyRes = await staffFetch("/api/v1/pro-admin/profile/passkeys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "verify",
        ...(label?.trim() ? { label: label.trim() } : {}),
        credential,
      }),
    });
    const data = await verifyRes.json();
    if (!verifyRes.ok) {
      throw new Error(data?.error?.message || "Unable to verify new passkey.");
    }
    return data;
  } catch (error) {
    if (error instanceof Error && error.name === "NotAllowedError") {
      throw new Error("Passkey request cancelled or unavailable. Please try again.");
    }
    throw error;
  }
}

import fs from "fs";
import path from "path";
import { del, get, put } from "@vercel/blob";
import { getLocalStorageRoot } from "./env";
import { isAllowedBlobStorageUrl } from "./security/url-safety";

function hasVercelBlobConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim() || process.env.BLOB_STORE_ID?.trim());
}

function resolveSafeLocalPath(storageKey: string): string {
  const root = getLocalStorageRoot();
  const cleanKey = storageKey.replace(/^\/+/, "");
  if (cleanKey.includes("..") || !/^[a-zA-Z0-9/_.-]+$/.test(cleanKey)) {
    throw new Error("Invalid storage key");
  }
  const target = path.resolve(root, cleanKey);
  if (!target.startsWith(root + path.sep)) {
    throw new Error("Storage path traversal blocked");
  }
  return target;
}

/**
 * Stores a CV document in private storage.
 * - Local disk when Vercel Blob is not configured.
 * - Private Vercel Blob store (`access: 'private'`) when `BLOB_READ_WRITE_TOKEN` or `BLOB_STORE_ID` is configured.
 */
export async function putPrivateObject(
  storageKey: string,
  buffer: Buffer,
  contentType = "application/octet-stream"
): Promise<{ storageKey: string }> {
  if (hasVercelBlobConfigured()) {
    const pathname = storageKey.replace(/^\/+/, "");
    const blob = await put(pathname, buffer, {
      access: "private",
      contentType,
      addRandomSuffix: true,
    });
    return { storageKey: blob.url };
  }

  const target = resolveSafeLocalPath(storageKey);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
  return { storageKey };
}

export async function getPrivateObject(storageKey: string): Promise<Buffer | null> {
  if (hasVercelBlobConfigured() && storageKey.startsWith("https://")) {
    if (!isAllowedBlobStorageUrl(storageKey)) {
      throw new Error("Disallowed external blob storage host");
    }
    const res = await get(storageKey, { access: "private" });
    if (!res || res.statusCode !== 200 || !res.stream) return null;
    const reader = res.stream.getReader();
    const chunks: Uint8Array[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c)));
  }

  const target = resolveSafeLocalPath(storageKey);
  if (!fs.existsSync(target)) return null;
  return fs.readFileSync(target);
}

export async function deletePrivateObject(storageKey: string): Promise<void> {
  if (hasVercelBlobConfigured() && storageKey.startsWith("https://")) {
    if (!isAllowedBlobStorageUrl(storageKey)) {
      throw new Error("Disallowed external blob storage host");
    }
    await del(storageKey);
    return;
  }

  const target = resolveSafeLocalPath(storageKey);
  if (fs.existsSync(target)) {
    fs.unlinkSync(target);
  }
}

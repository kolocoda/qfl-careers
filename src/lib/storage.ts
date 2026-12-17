import fs from "fs";
import path from "path";
import { getLocalStorageRoot } from "./env";
import { isAllowedBlobStorageUrl } from "./security/url-safety";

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

function encodeBlobPathSegments(storageKey: string): string {
  return storageKey
    .replace(/^\/+/, "")
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/**
 * Stores a CV document in private storage.
 * - Local disk when BLOB_READ_WRITE_TOKEN is unset.
 * - Vercel Blob REST API when BLOB_READ_WRITE_TOKEN is configured (returns canonical blob URL as storageKey).
 */
export async function putPrivateObject(
  storageKey: string,
  buffer: Buffer,
  contentType = "application/octet-stream"
): Promise<{ storageKey: string }> {
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN;
  if (blobToken) {
    const pathname = encodeBlobPathSegments(storageKey);
    const res = await fetch(`https://blob.vercel-storage.com/${pathname}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${blobToken}`,
        "x-api-version": "7",
        "x-content-type": contentType,
        "x-add-random-suffix": "1",
      },
      body: new Uint8Array(buffer),
    });
    if (!res.ok) {
      throw new Error(`Vercel Blob upload failed: ${res.status}`);
    }
    const data = (await res.json()) as { url?: string };
    if (!data.url) {
      throw new Error("Vercel Blob upload did not return a blob URL.");
    }
    return { storageKey: data.url };
  }

  const target = resolveSafeLocalPath(storageKey);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
  return { storageKey };
}

export async function getPrivateObject(storageKey: string): Promise<Buffer | null> {
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN;
  if (blobToken && storageKey.startsWith("https://")) {
    if (!isAllowedBlobStorageUrl(storageKey)) {
      throw new Error("Disallowed external blob storage host");
    }
    const res = await fetch(storageKey, {
      headers: { Authorization: `Bearer ${blobToken}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Vercel Blob read failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  const target = resolveSafeLocalPath(storageKey);
  if (!fs.existsSync(target)) return null;
  return fs.readFileSync(target);
}

export async function deletePrivateObject(storageKey: string): Promise<void> {
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN;
  if (blobToken && storageKey.startsWith("https://")) {
    if (!isAllowedBlobStorageUrl(storageKey)) {
      throw new Error("Disallowed external blob storage host");
    }
    const res = await fetch(`https://blob.vercel-storage.com/delete`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${blobToken}`,
        "x-api-version": "7",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ urls: [storageKey] }),
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Vercel Blob delete failed: ${res.status}`);
    }
    return;
  }

  const target = resolveSafeLocalPath(storageKey);
  if (fs.existsSync(target)) {
    fs.unlinkSync(target);
  }
}

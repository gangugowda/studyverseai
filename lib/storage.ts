import fs from "node:fs/promises";
import path from "node:path";
import { getDataDir, StorageConfigError } from "./db.ts";

function blobAccess(): "private" | "public" {
  return process.env.BLOB_ACCESS === "private" ? "private" : "public";
}

function useBlobStorage(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

function isRemoteRef(storageRef: string): boolean {
  return storageRef.startsWith("https://") || storageRef.startsWith("http://");
}

function localUploadDir(): string {
  if (process.env.VERCEL || process.env.VERCEL_ENV) {
    throw new StorageConfigError(
      "Durable file storage is not configured for serverless deployment. Set BLOB_READ_WRITE_TOKEN (Vercel Blob) in your environment variables.",
    );
  }
  return path.join(getDataDir(), "uploads");
}

function resolveLocalPath(storageRef: string): string {
  const safeName = path.basename(storageRef);
  return path.join(localUploadDir(), safeName);
}

/** Save an uploaded lecture/audio/transcript file to durable storage (Vercel Blob or local disk). */
export async function saveUpload(safeName: string, buffer: Buffer, contentType: string): Promise<string> {
  const cleanName = path.basename(safeName);
  if (useBlobStorage()) {
    const { put } = await import("@vercel/blob");
    const blob = await put(`materials/${cleanName}`, buffer, {
      access: blobAccess(),
      addRandomSuffix: true,
      contentType,
    });
    return blob.url;
  }
  const dir = localUploadDir();
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, cleanName), buffer);
  return cleanName;
}

/** Read an uploaded file from Vercel Blob or local disk. Returns null if missing. */
export async function readUpload(storageRef: string): Promise<Buffer | null> {
  if (isRemoteRef(storageRef) || useBlobStorage()) {
    if (!useBlobStorage()) return null;
    const { get } = await import("@vercel/blob");
    try {
      const result = await get(storageRef, { access: blobAccess() });
      if (!result || !result.stream) return null;
      const chunks: Buffer[] = [];
      const reader = result.stream.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) chunks.push(Buffer.from(value));
      }
      return Buffer.concat(chunks);
    } catch (err: unknown) {
      const e = err as { status?: number; statusCode?: number; name?: string };
      if (e?.status === 404 || e?.statusCode === 404 || e?.name === "BlobNotFoundError") return null;
      throw err;
    }
  }
  try {
    return await fs.readFile(resolveLocalPath(storageRef));
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw err;
  }
}

/** Delete an uploaded file from Vercel Blob or local disk (no-op if already missing). */
export async function deleteUpload(storageRef: string): Promise<void> {
  if (isRemoteRef(storageRef) || useBlobStorage()) {
    if (!useBlobStorage()) return;
    const { del } = await import("@vercel/blob");
    await del(storageRef);
    return;
  }
  try {
    await fs.unlink(resolveLocalPath(storageRef));
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") throw err;
  }
}

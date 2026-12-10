import { createHmac } from "node:crypto";
import { getCfEnv, getEnvVar } from "@/cloudflare/env";

export interface StorageAdapter {
  upload(key: string, buffer: Buffer): Promise<string>;
  getBuffer(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  deleteMany(keys: string[]): Promise<void>;
  createSignedUrl(key: string, expiresInSeconds?: number): string;
  verifySignedUrl(key: string, expires: number, signature: string): boolean;
  uploadObject(key: string, buffer: Buffer): Promise<string>;
  getObjectStream(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
  createSignedDownloadUrl(key: string, expiresInSeconds?: number): string;
}

function getSigningSecret(): string {
  return (
    getEnvVar("ENCRYPTION_MASTER_KEY") ||
    getEnvVar("AUTH_SECRET") ||
    "dev-secret-key-storage-32-chars-min"
  );
}

abstract class BaseStorageAdapter implements StorageAdapter {
  abstract upload(key: string, buffer: Buffer): Promise<string>;
  abstract getBuffer(key: string): Promise<Buffer>;
  abstract delete(key: string): Promise<void>;
  abstract deleteMany(keys: string[]): Promise<void>;

  protected sanitizeKey(key: string): string {
    return key.replace(/\.\./g, "").replace(/^\/+/, "");
  }

  async uploadObject(key: string, buffer: Buffer): Promise<string> {
    return this.upload(key, buffer);
  }

  async getObjectStream(key: string): Promise<Buffer> {
    return this.getBuffer(key);
  }

  async deleteObject(key: string): Promise<void> {
    return this.delete(key);
  }

  createSignedUrl(key: string, expiresInSeconds = 3600): string {
    const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const stringToSign = `${this.sanitizeKey(key)}:${expires}`;
    const signature = createHmac("sha256", getSigningSecret())
      .update(stringToSign)
      .digest("hex");
    return `/api/storage/download?key=${encodeURIComponent(
      this.sanitizeKey(key)
    )}&expires=${expires}&sig=${signature}`;
  }

  createSignedDownloadUrl(key: string, expiresInSeconds = 3600): string {
    return this.createSignedUrl(key, expiresInSeconds);
  }

  verifySignedUrl(key: string, expires: number, signature: string): boolean {
    if (Date.now() / 1000 > expires) return false;
    const stringToSign = `${this.sanitizeKey(key)}:${expires}`;
    const expected = createHmac("sha256", getSigningSecret())
      .update(stringToSign)
      .digest("hex");
    return expected === signature;
  }
}

/**
 * Native Cloudflare R2 Binding Adapter (env.FILES).
 * Automatically provisioned during 1-click "Deploy to Cloudflare".
 */
export class CloudflareR2BindingAdapter extends BaseStorageAdapter {
  private getBucket() {
    const bucket = getCfEnv().FILES;
    if (!bucket) {
      throw new Error(
        "Cloudflare R2 binding 'FILES' is not configured. Check wrangler.jsonc r2_buckets."
      );
    }
    return bucket;
  }

  async upload(key: string, buffer: Buffer): Promise<string> {
    const safeKey = this.sanitizeKey(key);
    const bucket = this.getBucket();
    const bytes = new Uint8Array(
      buffer.buffer,
      buffer.byteOffset,
      buffer.byteLength
    );
    await bucket.put(safeKey, bytes);
    return safeKey;
  }

  async getBuffer(key: string): Promise<Buffer> {
    const safeKey = this.sanitizeKey(key);
    const bucket = this.getBucket();
    const obj = await bucket.get(safeKey);
    if (!obj) {
      throw new Error(`Attachment not found in R2: ${safeKey}`);
    }
    const ab = await obj.arrayBuffer();
    return Buffer.from(ab);
  }

  async delete(key: string): Promise<void> {
    const safeKey = this.sanitizeKey(key);
    const bucket = this.getBucket();
    await bucket.delete(safeKey);
  }

  async deleteMany(keys: string[]): Promise<void> {
    const uniqueKeys = Array.from(
      new Set(keys.map((k) => this.sanitizeKey(k)).filter(Boolean))
    );
    if (uniqueKeys.length === 0) return;
    const bucket = this.getBucket();
    const BATCH_SIZE = 500;
    for (let i = 0; i < uniqueKeys.length; i += BATCH_SIZE) {
      await bucket.delete(uniqueKeys.slice(i, i + BATCH_SIZE));
    }
  }
}

let cachedAdapter: StorageAdapter | null = null;

export function resolveStorageProvider(): "r2" {
  return "r2";
}

export function getStorageAdapter(): StorageAdapter {
  if (!cachedAdapter) {
    cachedAdapter = new CloudflareR2BindingAdapter();
  }
  return cachedAdapter;
}

export function buildStorageKey(
  organizationId: string,
  fileName: string
): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const randomSuffix = Math.random().toString(36).substring(2, 10);
  const sanitized = fileName
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^_+|_+$/g, "");

  return `${organizationId}/${yyyy}/${mm}/${randomSuffix}-${sanitized}`;
}

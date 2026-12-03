import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { getEnvVar } from "@/cloudflare/env";

const ALGORITHM = "aes-256-gcm";

function getKeyBuffer(): Buffer {
  const rawKey =
    getEnvVar("ENCRYPTION_MASTER_KEY") ||
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  if (rawKey.length === 64) {
    return Buffer.from(rawKey, "hex");
  }
  // Fallback pad/slice to 32 bytes
  const buf = Buffer.alloc(32);
  buf.write(rawKey, "utf8");
  return buf;
}

export interface EncryptedPayload {
  cipherText: string;
  iv: string;
  authTag: string;
}

/**
 * Encrypts a plaintext string (e.g., OAuth refresh token) using AES-256-GCM.
 * Generates a unique 16-byte initialization vector and authentication tag per invocation.
 */
export function encryptToken(plainText: string): EncryptedPayload {
  const key = getKeyBuffer();
  const iv = randomBytes(16);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(plainText, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");

  return {
    cipherText: encrypted,
    iv: iv.toString("hex"),
    authTag,
  };
}

/**
 * Decrypts a cipher string using AES-256-GCM and verifies the authentication tag.
 */
export function decryptToken(
  cipherTextHex: string,
  ivHex: string,
  authTagHex: string
): string {
  const key = getKeyBuffer();
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const decipher = createDecipheriv(ALGORITHM, key, iv);

  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(cipherTextHex, "hex", "utf8");
  decrypted += decipher.final("utf8");

  return decrypted;
}

/**
 * Helper to encrypt both access and refresh tokens under a shared IV and tag pair.
 */
export function encryptOAuthTokens(tokens: {
  accessToken?: string | null;
  refreshToken?: string | null;
}): {
  encryptedAccessToken: string | null;
  encryptedRefreshToken: string | null;
  tokenIv: string | null;
  tokenAuthTag: string | null;
} {
  if (!tokens.accessToken && !tokens.refreshToken) {
    return {
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      tokenIv: null,
      tokenAuthTag: null,
    };
  }

  const serialized = JSON.stringify({
    accessToken: tokens.accessToken || "",
    refreshToken: tokens.refreshToken || "",
  });

  const encrypted = encryptToken(serialized);

  return {
    encryptedAccessToken: encrypted.cipherText,
    encryptedRefreshToken: encrypted.cipherText,
    tokenIv: encrypted.iv,
    tokenAuthTag: encrypted.authTag,
  };
}

/**
 * Helper to decrypt access and refresh tokens.
 */
export function decryptOAuthTokens(connection: {
  encryptedAccessToken?: string | null;
  encryptedRefreshToken?: string | null;
  tokenIv?: string | null;
  tokenAuthTag?: string | null;
}): { accessToken: string; refreshToken: string } {
  if (!connection.encryptedAccessToken || !connection.tokenIv || !connection.tokenAuthTag) {
    return { accessToken: "", refreshToken: "" };
  }

  try {
    const raw = decryptToken(
      connection.encryptedAccessToken,
      connection.tokenIv,
      connection.tokenAuthTag
    );
    const parsed = JSON.parse(raw);
    return {
      accessToken: parsed.accessToken || "",
      refreshToken: parsed.refreshToken || "",
    };
  } catch (err) {
    console.error("[crypto] Failed to decrypt OAuth tokens:", err);
    return { accessToken: "", refreshToken: "" };
  }
}

/**
 * Validates encryption key integrity at boot or runtime by executing
 * a full AES-256-GCM encrypt/decrypt round-trip check.
 */
export function testEncryptionKey(): boolean {
  try {
    const sample = "local-help-scout-aes256gcm-key-integrity-check";
    const { cipherText, iv, authTag } = encryptToken(sample);
    const decrypted = decryptToken(cipherText, iv, authTag);
    return decrypted === sample;
  } catch (err) {
    console.error("[crypto] Encryption key integrity test failed:", err);
    return false;
  }
}



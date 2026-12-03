import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { devicePushTokens } from "@/db/schema";

/**
 * Expo Push Service integration (https://docs.expo.dev/push-notifications/sending-notifications/).
 * Tokens live in the PUBLIC `device_push_tokens` table and are always filtered by
 * organization_id + user_id to preserve tenant isolation.
 */

const EXPO_PUSH_ENDPOINT = "https://exp.host/--/api/v2/push/send";
const EXPO_TOKEN_REGEX = /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/;
const MAX_BATCH = 100;

export async function ensureDevicePushTokensTable(): Promise<void> {
  // Provisioned via Cloudflare D1 migrations
}

export function isValidExpoPushToken(token: string): boolean {
  return EXPO_TOKEN_REGEX.test(token);
}

export async function registerDevicePushToken(params: {
  organizationId: string;
  userId: string;
  expoPushToken: string;
  platform: string;
  deviceName?: string | null;
}) {
  await ensureDevicePushTokensTable();
  const now = new Date();
  const platform = params.platform === "ios" ? "ios" : "android";

  const [row] = await db
    .insert(devicePushTokens)
    .values({
      organizationId: params.organizationId,
      userId: params.userId,
      expoPushToken: params.expoPushToken,
      platform,
      deviceName: params.deviceName?.slice(0, 128) || null,
      lastSeenAt: now,
    })
    .onConflictDoUpdate({
      target: devicePushTokens.expoPushToken,
      set: {
        organizationId: params.organizationId,
        userId: params.userId,
        platform,
        deviceName: params.deviceName?.slice(0, 128) || null,
        lastSeenAt: now,
        updatedAt: now,
      },
    })
    .returning();

  return row;
}

export async function unregisterDevicePushToken(params: {
  userId: string;
  expoPushToken: string;
}) {
  await ensureDevicePushTokensTable();
  await db
    .delete(devicePushTokens)
    .where(
      and(
        eq(devicePushTokens.expoPushToken, params.expoPushToken),
        eq(devicePushTokens.userId, params.userId)
      )
    );
}

export async function getUserPushTokens(
  organizationId: string,
  userId: string
): Promise<string[]> {
  await ensureDevicePushTokensTable();
  const rows = await db
    .select({ token: devicePushTokens.expoPushToken })
    .from(devicePushTokens)
    .where(
      and(
        eq(devicePushTokens.organizationId, organizationId),
        eq(devicePushTokens.userId, userId)
      )
    );
  return rows.map((r) => r.token);
}

export interface ExpoPushMessage {
  to: string;
  title: string;
  body?: string;
  data?: Record<string, unknown>;
  sound?: "default" | null;
  badge?: number;
  channelId?: string;
  priority?: "default" | "normal" | "high";
}

interface ExpoPushTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

/**
 * Sends push messages through the Expo Push Service in batches of 100.
 * Tokens reported as `DeviceNotRegistered` are pruned automatically.
 * Never throws — push delivery is best-effort and must not break notification jobs.
 */
export async function sendExpoPushMessages(
  messages: ExpoPushMessage[]
): Promise<{ sent: number; failed: number }> {
  const valid = messages.filter((m) => isValidExpoPushToken(m.to));
  if (valid.length === 0) return { sent: 0, failed: 0 };

  let sent = 0;
  let failed = 0;
  const deadTokens: string[] = [];

  for (let i = 0; i < valid.length; i += MAX_BATCH) {
    const batch = valid.slice(i, i + MAX_BATCH);
    try {
      const headers: Record<string, string> = {
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json",
      };
      // Optional: enable "Enhanced Push Security" in your Expo account and set this token.
      if (process.env.EXPO_ACCESS_TOKEN) {
        headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
      }

      const res = await fetch(EXPO_PUSH_ENDPOINT, {
        method: "POST",
        headers,
        body: JSON.stringify(
          batch.map((m) => ({
            sound: "default",
            channelId: "default",
            priority: "high",
            ...m,
          }))
        ),
      });

      const json = (await res.json().catch(() => null)) as {
        data?: ExpoPushTicket[];
        errors?: unknown;
      } | null;

      if (!res.ok || !json?.data) {
        failed += batch.length;
        console.warn("[push] Expo push request failed:", res.status, json?.errors);
        continue;
      }

      json.data.forEach((ticket, idx) => {
        if (ticket.status === "ok") {
          sent++;
        } else {
          failed++;
          if (ticket.details?.error === "DeviceNotRegistered") {
            deadTokens.push(batch[idx].to);
          }
        }
      });
    } catch (err) {
      failed += batch.length;
      console.warn(
        "[push] Expo push network error:",
        err instanceof Error ? err.message : err
      );
    }
  }

  if (deadTokens.length > 0) {
    try {
      await db
        .delete(devicePushTokens)
        .where(inArray(devicePushTokens.expoPushToken, deadTokens));
    } catch {
      // best-effort cleanup
    }
  }

  return { sent, failed };
}

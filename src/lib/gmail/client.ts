import { eq } from "drizzle-orm";
import { db, getTenantDb } from "@/db";
import { mailboxConnections, organizations } from "@/db/schema";
import { decryptOAuthTokens, encryptOAuthTokens } from "@/lib/crypto/tokens";
import { isGmailProvider } from "@/lib/mailbox/types";
import { getEnvVar } from "@/cloudflare/env";

const globalForMailboxOrg = globalThis as unknown as {
  mailboxOrgCache?: Map<string, string>;
};

const mailboxOrgCache =
  globalForMailboxOrg.mailboxOrgCache ??
  (globalForMailboxOrg.mailboxOrgCache = new Map<string, string>());

async function resolveMailboxTenantDb(
  mailboxId: string,
  organizationId?: string
) {
  if (organizationId) {
    mailboxOrgCache.set(mailboxId, organizationId);
    return getTenantDb(organizationId);
  }
  const cachedOrgId = mailboxOrgCache.get(mailboxId);
  if (cachedOrgId) {
    return getTenantDb(cachedOrgId);
  }
  const orgs = await db.select({ id: organizations.id }).from(organizations);
  for (const org of orgs) {
    try {
      const tenantDb = getTenantDb(org.id);
      const [found] = await tenantDb
        .select({ id: mailboxConnections.id })
        .from(mailboxConnections)
        .where(eq(mailboxConnections.mailboxId, mailboxId))
        .limit(1);
      if (found) {
        mailboxOrgCache.set(mailboxId, org.id);
        return tenantDb;
      }
    } catch {
      // Skip org if tenant schema not provisioned yet
    }
  }
  return db;
}

export interface GmailHistoryMessageAdded {
  message: {
    id: string;
    threadId: string;
    labelIds?: string[];
  };
}

export interface GmailHistoryMessageDeleted {
  message: {
    id: string;
    threadId: string;
    labelIds?: string[];
  };
}

export interface GmailHistoryLabelEvent {
  message: {
    id: string;
    threadId: string;
    labelIds?: string[];
  };
  labelIds: string[];
}

export interface GmailHistoryRecord {
  id: string;
  messagesAdded?: GmailHistoryMessageAdded[];
  messagesDeleted?: GmailHistoryMessageDeleted[];
  labelsAdded?: GmailHistoryLabelEvent[];
  labelsRemoved?: GmailHistoryLabelEvent[];
  messages?: Array<{ id: string; threadId: string }>;
}

export interface GmailHistoryListResponse {
  history?: GmailHistoryRecord[];
  nextPageToken?: string;
  historyId?: string;
}

export interface GmailMessagePartHeader {
  name: string;
  value: string;
}

export interface GmailMessagePartBody {
  attachmentId?: string;
  size: number;
  data?: string; // base64url encoded
}

export interface GmailMessagePart {
  partId?: string;
  mimeType: string;
  filename?: string;
  headers?: GmailMessagePartHeader[];
  body?: GmailMessagePartBody;
  parts?: GmailMessagePart[];
}

export interface GmailMessagePayload extends GmailMessagePart {
  headers: GmailMessagePartHeader[];
}

export interface GmailMessageResponse {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  historyId?: string;
  internalDate?: string;
  payload?: GmailMessagePayload;
  raw?: string;
  sizeEstimate?: number;
}

export interface GmailListMessagesResponse {
  messages?: Array<{ id: string; threadId: string }>;
  nextPageToken?: string;
  resultSizeEstimate?: number;
}

export class GmailApiError extends Error {
  statusCode: number;
  isHistoryExpired: boolean;
  isRateLimited: boolean;

  constructor(
    message: string,
    statusCode: number,
    isHistoryExpired = false,
    isRateLimited = false
  ) {
    super(message);
    this.name = "GmailApiError";
    this.statusCode = statusCode;
    this.isHistoryExpired = isHistoryExpired;
    this.isRateLimited = isRateLimited;
  }
}

/**
 * Retrieves a valid OAuth access token for a given mailbox, automatically refreshing
 * if the token is within 5 minutes of expiration or when forceRefresh is true.
 */
export async function getValidAccessToken(
  mailboxId: string,
  forceRefresh = false,
  organizationId?: string
): Promise<string> {
  const tenantDb = await resolveMailboxTenantDb(mailboxId, organizationId);
  const [conn] = await tenantDb
    .select()
    .from(mailboxConnections)
    .where(eq(mailboxConnections.mailboxId, mailboxId))
    .limit(1);

  if (!conn) {
    throw new Error(`[gmail] No connection found for mailbox ${mailboxId}`);
  }

  // Hard gate: never run Google OAuth refresh against Outlook / Zoho / IMAP.
  // Do not mutate connection status here — that caused false reauth_required on Yahoo.
  if (!isGmailProvider(conn.provider)) {
    throw new Error(
      `[gmail] Refusing token refresh for non-Gmail provider "${conn.provider}" on mailbox ${mailboxId}`
    );
  }

  if (conn.status === "disconnected") {
    throw new Error(`[gmail] Mailbox ${mailboxId} is disconnected`);
  }

  const { accessToken, refreshToken } = decryptOAuthTokens(conn);

  const clientId =
    getEnvVar("GOOGLE_MAILBOX_CLIENT_ID") ||
    getEnvVar("GOOGLE_CLIENT_ID") ||
    "";
  const clientSecret =
    getEnvVar("GOOGLE_MAILBOX_CLIENT_SECRET") ||
    getEnvVar("GOOGLE_CLIENT_SECRET") ||
    "";

  const isDevSample =
    refreshToken.startsWith("1//dev-sample") ||
    accessToken.startsWith("ya29.dev-sample") ||
    !clientId ||
    clientId.includes("your-google-oauth-client-id") ||
    clientId.includes("your-google-mailbox-client-id");

  // If in dev simulation mode, return token or mock token
  if (isDevSample) {
    return accessToken || "ya29.dev-simulated-access-token";
  }

  // Check if token expires within 5 minutes
  const now = Date.now();
  const expiresAt = conn.tokenExpiresAt ? conn.tokenExpiresAt.getTime() : 0;
  const isExpiringSoon = expiresAt - now < 5 * 60 * 1000;

  if (accessToken && !isExpiringSoon && !forceRefresh) {
    return accessToken;
  }

  // Token is expired or expiring soon -> Refresh using refresh_token
  if (!refreshToken) {
    await tenantDb
      .update(mailboxConnections)
      .set({
        status: "reauth_required",
        lastError: "Refresh token missing. Reauthorization required.",
        updatedAt: new Date(),
      })
      .where(eq(mailboxConnections.mailboxId, mailboxId));

    throw new Error(
      `[gmail] Refresh token missing for mailbox ${mailboxId}. Reauthorization required.`
    );
  }

  const refreshRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!refreshRes.ok) {
    const errorBody = await refreshRes.text();
    console.error(`[gmail] Token refresh failed for mailbox ${mailboxId}:`, errorBody);

    await tenantDb
      .update(mailboxConnections)
      .set({
        status: "reauth_required",
        lastError: `OAuth refresh failed: ${errorBody}`,
        updatedAt: new Date(),
      })
      .where(eq(mailboxConnections.mailboxId, mailboxId));

    throw new Error(`[gmail] Token refresh failed for mailbox ${mailboxId}`);
  }

  const refreshData = await refreshRes.json();
  const newAccessToken = refreshData.access_token as string;
  const expiresInSeconds = Number(refreshData.expires_in || 3600);
  const newExpiresAt = new Date(Date.now() + expiresInSeconds * 1000);

  // Encrypt and save refreshed tokens
  const encrypted = encryptOAuthTokens({
    accessToken: newAccessToken,
    refreshToken: refreshData.refresh_token || refreshToken,
  });

  await tenantDb
    .update(mailboxConnections)
    .set({
      encryptedAccessToken: encrypted.encryptedAccessToken,
      encryptedRefreshToken: encrypted.encryptedRefreshToken,
      tokenIv: encrypted.tokenIv,
      tokenAuthTag: encrypted.tokenAuthTag,
      tokenExpiresAt: newExpiresAt,
      status: "connected",
      lastError: null,
      updatedAt: new Date(),
    })
    .where(eq(mailboxConnections.mailboxId, mailboxId));

  return newAccessToken;
}

/**
 * Executes an authenticated request against the Google Gmail REST API
 * with exponential backoff retry for HTTP 429, 403 rateLimitExceeded, and 5xx,
 * plus automatic 401 token refresh.
 */
async function gmailFetch<T>(
  mailboxId: string,
  endpoint: string,
  options: RequestInit = {},
  organizationId?: string
): Promise<T> {
  const maxRetries = 4;
  const backoffDelaysMs = [2000, 5000, 10000, 20000];
  let token = await getValidAccessToken(mailboxId, false, organizationId);

  const url = endpoint.startsWith("http")
    ? endpoint
    : `https://gmail.googleapis.com/gmail/v1/users/me/${endpoint.replace(/^\//, "")}`;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...options.headers,
    };

    const response = await fetch(url, { ...options, headers });

    if (response.ok) {
      const text = await response.text();
      return (text ? JSON.parse(text) : {}) as T;
    }

    // Handle 401 Unauthorized once by forcing an OAuth token refresh
    if (response.status === 401 && attempt === 0) {
      token = await getValidAccessToken(mailboxId, true, organizationId);
      continue;
    }

    const errorText = await response.text();
    const isRateLimit403 =
      response.status === 403 &&
      (errorText.includes("rateLimitExceeded") ||
        errorText.includes("userRateLimitExceeded") ||
        errorText.includes("totalQueryCostPerMinutePerUser") ||
        errorText.includes("RATE_LIMIT_EXCEEDED"));
    const isTransient =
      response.status === 429 ||
      response.status === 502 ||
      response.status === 503 ||
      response.status === 504 ||
      isRateLimit403;

    if (isTransient && attempt < maxRetries) {
      const retryAfterHeader = response.headers.get("retry-after");
      const baseDelay =
        backoffDelaysMs[attempt] ?? backoffDelaysMs[backoffDelaysMs.length - 1];
      const retryAfterMs = retryAfterHeader
        ? Math.max(Number(retryAfterHeader) * 1000, baseDelay)
        : baseDelay + Math.floor(Math.random() * 500);
      await new Promise((resolve) => setTimeout(resolve, retryAfterMs));
      continue;
    }

    const isHistoryExpired =
      response.status === 404 &&
      (errorText.includes("historyId not found") ||
        errorText.includes("History id not found") ||
        errorText.includes("historyId"));

    throw new GmailApiError(
      `Gmail API error (${response.status}): ${errorText}`,
      response.status,
      isHistoryExpired,
      response.status === 429 || isRateLimit403
    );
  }

  throw new GmailApiError("Gmail API max retries exceeded", 429, false, true);
}

/**
 * Lists history records since startHistoryId for two-way incremental synchronization.
 */
export async function listHistory(
  mailboxId: string,
  startHistoryId: string,
  pageToken?: string,
  organizationId?: string
): Promise<GmailHistoryListResponse> {
  const query = new URLSearchParams({ startHistoryId });
  for (const ht of [
    "messageAdded",
    "messageDeleted",
    "labelAdded",
    "labelRemoved",
  ]) {
    query.append("historyTypes", ht);
  }
  if (pageToken) query.set("pageToken", pageToken);

  return gmailFetch<GmailHistoryListResponse>(
    mailboxId,
    `history?${query.toString()}`,
    {},
    organizationId
  );
}

/**
 * Fetches a full message payload by its Gmail message ID.
 */
export async function getMessage(
  mailboxId: string,
  gmailMessageId: string,
  format: "full" | "raw" | "metadata" = "full",
  organizationId?: string
): Promise<GmailMessageResponse> {
  return gmailFetch<GmailMessageResponse>(
    mailboxId,
    `messages/${gmailMessageId}?format=${format}`,
    {},
    organizationId
  );
}

/**
 * Lists messages matching an optional Gmail search query (e.g., 'after:2026/01/01').
 */
export async function listMessages(
  mailboxId: string,
  q?: string,
  maxResults = 50,
  pageToken?: string,
  organizationId?: string,
  includeSpamTrash = false
): Promise<GmailListMessagesResponse> {
  const query = new URLSearchParams({ maxResults: String(maxResults) });
  if (q) query.set("q", q);
  if (pageToken) query.set("pageToken", pageToken);
  if (includeSpamTrash) query.set("includeSpamTrash", "true");

  return gmailFetch<GmailListMessagesResponse>(
    mailboxId,
    `messages?${query.toString()}`,
    {},
    organizationId
  );
}

/**
 * Fetches the mailbox's live Gmail profile (emailAddress, totals, and current historyId)
 * without downloading any message bodies.
 */
export async function getMailboxProfile(
  mailboxId: string,
  organizationId?: string
): Promise<{
  emailAddress: string;
  messagesTotal: number;
  threadsTotal: number;
  historyId: string;
}> {
  return gmailFetch<{
    emailAddress: string;
    messagesTotal: number;
    threadsTotal: number;
    historyId: string;
  }>(mailboxId, "profile", {}, organizationId);
}

/**
 * Registers a Google Cloud Pub/Sub topic to watch for mailbox changes.
 */
export async function watchMailbox(
  mailboxId: string,
  topicName: string,
  organizationId?: string
): Promise<{ historyId: string; expiration: string }> {
  return gmailFetch<{ historyId: string; expiration: string }>(
    mailboxId,
    "watch",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topicName,
        labelIds: ["INBOX"],
      }),
    },
    organizationId
  );
}

/**
 * Stops an active Google Cloud Pub/Sub watch.
 */
export async function stopWatch(
  mailboxId: string,
  organizationId?: string
): Promise<void> {
  await gmailFetch<Record<string, unknown>>(
    mailboxId,
    "stop",
    {
      method: "POST",
    },
    organizationId
  );
}

/**
 * Sends a raw RFC 5322 formatted email message via the Gmail API.
 */
export async function sendRawMessage(
  mailboxId: string,
  rawBase64Url: string,
  threadId?: string,
  organizationId?: string
): Promise<{ id: string; threadId: string; labelIds: string[] }> {
  const body: { raw: string; threadId?: string } = { raw: rawBase64Url };
  if (threadId) body.threadId = threadId;

  return gmailFetch<{ id: string; threadId: string; labelIds: string[] }>(
    mailboxId,
    "messages/send",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    organizationId
  );
}

/**
 * Alias for sendRawMessage per Phase 4 specification.
 */
export const sendMessage = sendRawMessage;

/**
 * Downloads a binary attachment payload from Gmail.
 */
export async function getAttachmentData(
  mailboxId: string,
  messageId: string,
  attachmentId: string,
  organizationId?: string
): Promise<Buffer> {
  const res = await gmailFetch<{ data: string; size: number }>(
    mailboxId,
    `messages/${messageId}/attachments/${attachmentId}`,
    {},
    organizationId
  );

  return Buffer.from(res.data, "base64url");
}

function isSyntheticGmailThreadId(gmailThreadId?: string | null): boolean {
  if (!gmailThreadId) return true;
  // IMAP/Outlook/Zoho opaque ids must never hit the Gmail API (would OAuth-refresh the wrong mailbox).
  return /^(sim_|sim-|local-|dev-|sample-|imap:|imap-thread:|outlook:|outlook-thread:|zoho:|zoho-thread:)/i.test(
    gmailThreadId.trim()
  );
}

/**
 * Moves a Gmail thread to Trash (HelpDesk -> Gmail write-back).
 */
export async function trashGmailThread(
  mailboxId: string,
  gmailThreadId: string,
  organizationId?: string
): Promise<boolean> {
  if (isSyntheticGmailThreadId(gmailThreadId)) return false;
  const token = await getValidAccessToken(mailboxId, false, organizationId);
  if (token.startsWith("ya29.dev-")) return false;

  await gmailFetch<Record<string, unknown>>(
    mailboxId,
    `threads/${encodeURIComponent(gmailThreadId)}/trash`,
    { method: "POST" },
    organizationId
  );
  return true;
}

/**
 * Restores a Gmail thread from Trash (HelpDesk -> Gmail write-back).
 */
export async function untrashGmailThread(
  mailboxId: string,
  gmailThreadId: string,
  organizationId?: string
): Promise<boolean> {
  if (isSyntheticGmailThreadId(gmailThreadId)) return false;
  const token = await getValidAccessToken(mailboxId, false, organizationId);
  if (token.startsWith("ya29.dev-")) return false;

  await gmailFetch<Record<string, unknown>>(
    mailboxId,
    `threads/${encodeURIComponent(gmailThreadId)}/untrash`,
    { method: "POST" },
    organizationId
  );
  return true;
}

/**
 * Adds or removes Gmail labels (e.g., SPAM, STARRED, UNREAD, INBOX) on a thread.
 */
export async function modifyGmailThreadLabels(
  mailboxId: string,
  gmailThreadId: string,
  addLabelIds: string[],
  removeLabelIds: string[],
  organizationId?: string
): Promise<boolean> {
  if (isSyntheticGmailThreadId(gmailThreadId)) return false;
  if (addLabelIds.length === 0 && removeLabelIds.length === 0) return false;

  const token = await getValidAccessToken(mailboxId, false, organizationId);
  if (token.startsWith("ya29.dev-")) return false;

  await gmailFetch<Record<string, unknown>>(
    mailboxId,
    `threads/${encodeURIComponent(gmailThreadId)}/modify`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        addLabelIds,
        removeLabelIds,
      }),
    },
    organizationId
  );
  return true;
}


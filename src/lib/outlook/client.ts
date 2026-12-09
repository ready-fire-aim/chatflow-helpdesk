import { eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { mailboxConnections } from "@/db/schema";
import { decryptOAuthTokens, encryptOAuthTokens } from "@/lib/crypto/tokens";

const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

export const MICROSOFT_MAIL_SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "User.Read",
  "Mail.ReadWrite",
  "Mail.ReadWrite.Shared",
  "Mail.Send",
  "Mail.Send.Shared",
].join(" ");

export interface OutlookDeltaCursor {
  inboxDeltaLink?: string | null;
  sentDeltaLink?: string | null;
}

export interface GraphMailAddress {
  emailAddress?: { name?: string; address?: string };
}

export interface GraphMessage {
  id: string;
  conversationId?: string;
  subject?: string;
  bodyPreview?: string;
  body?: { contentType?: string; content?: string };
  from?: GraphMailAddress;
  toRecipients?: GraphMailAddress[];
  ccRecipients?: GraphMailAddress[];
  bccRecipients?: GraphMailAddress[];
  receivedDateTime?: string;
  sentDateTime?: string;
  internetMessageId?: string;
  internetMessageHeaders?: Array<{ name?: string; value?: string }>;
  hasAttachments?: boolean;
  isDraft?: boolean;
  isRead?: boolean;
  parentFolderId?: string;
  "@removed"?: { reason?: string };
}

export interface GraphAttachment {
  id: string;
  name?: string;
  contentType?: string;
  size?: number;
  isInline?: boolean;
  contentId?: string;
  contentBytes?: string;
  "@odata.type"?: string;
}

export interface GraphSubscription {
  id: string;
  resource: string;
  expirationDateTime: string;
  clientState?: string;
}

function getMicrosoftOAuthConfig() {
  const clientId = process.env.MICROSOFT_MAILBOX_CLIENT_ID || "";
  const clientSecret = process.env.MICROSOFT_MAILBOX_CLIENT_SECRET || "";
  const tenantId = process.env.MICROSOFT_MAILBOX_TENANT_ID || "common";
  return { clientId, clientSecret, tenantId };
}

export function isMicrosoftOAuthConfigured(): boolean {
  const { clientId, clientSecret } = getMicrosoftOAuthConfig();
  return Boolean(
    clientId &&
      clientSecret &&
      !clientId.includes("your-microsoft") &&
      !clientSecret.includes("your-microsoft")
  );
}

export function getMicrosoftAuthorizeUrl(params: {
  redirectUri: string;
  state: string;
  loginHint?: string;
}): string {
  const { clientId, tenantId } = getMicrosoftOAuthConfig();
  const url = new URL(
    `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/authorize`
  );
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_mode", "query");
  url.searchParams.set("scope", MICROSOFT_MAIL_SCOPES);
  url.searchParams.set("state", params.state);
  url.searchParams.set("prompt", "select_account");
  if (params.loginHint) {
    url.searchParams.set("login_hint", params.loginHint);
  }
  return url.toString();
}

export async function exchangeMicrosoftAuthCode(params: {
  code: string;
  redirectUri: string;
}): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  scope?: string;
}> {
  const { clientId, clientSecret, tenantId } = getMicrosoftOAuthConfig();
  const tokenRes = await fetch(
    `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code: params.code,
        redirect_uri: params.redirectUri,
        grant_type: "authorization_code",
        scope: MICROSOFT_MAIL_SCOPES,
      }),
    }
  );

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`Microsoft token exchange failed: ${errText}`);
  }

  const data = await tokenRes.json();
  return {
    accessToken: data.access_token as string,
    refreshToken: data.refresh_token as string | undefined,
    expiresIn: Number(data.expires_in || 3600),
    scope: data.scope as string | undefined,
  };
}

export async function getValidMicrosoftAccessToken(
  mailboxId: string,
  organizationId: string,
  forceRefresh = false
): Promise<string> {
  const db = getTenantDb(organizationId);
  const [conn] = await db
    .select()
    .from(mailboxConnections)
    .where(eq(mailboxConnections.mailboxId, mailboxId))
    .limit(1);

  if (!conn) {
    throw new Error(`[outlook] No connection found for mailbox ${mailboxId}`);
  }
  if (conn.status === "disconnected") {
    throw new Error(`[outlook] Mailbox ${mailboxId} is disconnected`);
  }

  const { accessToken, refreshToken } = decryptOAuthTokens(conn);
  const { clientId, clientSecret, tenantId } = getMicrosoftOAuthConfig();

  const isDevSample =
    refreshToken.startsWith("1//dev-sample") ||
    accessToken.startsWith("ya29.dev-sample") ||
    accessToken.startsWith("ewA.dev-sample") ||
    !clientId;

  if (isDevSample) {
    return accessToken || "ewA.dev-simulated-microsoft-access-token";
  }

  const now = Date.now();
  const expiresAt = conn.tokenExpiresAt ? conn.tokenExpiresAt.getTime() : 0;
  const isExpiringSoon = expiresAt - now < 5 * 60 * 1000;

  if (accessToken && !isExpiringSoon && !forceRefresh) {
    return accessToken;
  }

  if (!refreshToken) {
    await db
      .update(mailboxConnections)
      .set({
        status: "reauth_required",
        lastError: "Microsoft refresh token missing. Reauthorization required.",
        updatedAt: new Date(),
      })
      .where(eq(mailboxConnections.mailboxId, mailboxId));
    throw new Error(
      `[outlook] Refresh token missing for mailbox ${mailboxId}. Reauthorization required.`
    );
  }

  const refreshRes = await fetch(
    `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
        scope: MICROSOFT_MAIL_SCOPES,
      }),
    }
  );

  if (!refreshRes.ok) {
    const errorBody = await refreshRes.text();
    await db
      .update(mailboxConnections)
      .set({
        status: "reauth_required",
        lastError: `Microsoft OAuth refresh failed: ${errorBody}`,
        updatedAt: new Date(),
      })
      .where(eq(mailboxConnections.mailboxId, mailboxId));
    throw new Error(`[outlook] Token refresh failed for mailbox ${mailboxId}`);
  }

  const refreshData = await refreshRes.json();
  const newAccessToken = refreshData.access_token as string;
  const newRefreshToken =
    (refreshData.refresh_token as string | undefined) || refreshToken;
  const expiresInSeconds = Number(refreshData.expires_in || 3600);
  const encrypted = encryptOAuthTokens({
    accessToken: newAccessToken,
    refreshToken: newRefreshToken,
  });

  await db
    .update(mailboxConnections)
    .set({
      encryptedAccessToken: encrypted.encryptedAccessToken,
      encryptedRefreshToken: encrypted.encryptedRefreshToken,
      tokenIv: encrypted.tokenIv,
      tokenAuthTag: encrypted.tokenAuthTag,
      tokenExpiresAt: new Date(Date.now() + expiresInSeconds * 1000),
      status: "connected",
      lastError: null,
      updatedAt: new Date(),
    })
    .where(eq(mailboxConnections.mailboxId, mailboxId));

  return newAccessToken;
}

async function graphFetch<T = unknown>(
  mailboxId: string,
  organizationId: string,
  pathOrUrl: string,
  init: RequestInit = {}
): Promise<T> {
  const token = await getValidMicrosoftAccessToken(mailboxId, organizationId);
  const url = pathOrUrl.startsWith("http")
    ? pathOrUrl
    : `${GRAPH_BASE}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;

  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(init.headers || {}),
    },
  });

  if (res.status === 401) {
    const retryToken = await getValidMicrosoftAccessToken(
      mailboxId,
      organizationId,
      true
    );
    const retry = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${retryToken}`,
        Accept: "application/json",
        ...(init.headers || {}),
      },
    });
    if (!retry.ok) {
      throw new Error(
        `[outlook] Graph ${retry.status}: ${await retry.text()}`
      );
    }
    if (retry.status === 204) return {} as T;
    return (await retry.json()) as T;
  }

  if (!res.ok) {
    throw new Error(`[outlook] Graph ${res.status}: ${await res.text()}`);
  }
  if (res.status === 204) return {} as T;
  return (await res.json()) as T;
}

export function parseOutlookDeltaCursor(
  raw: string | null | undefined
): OutlookDeltaCursor {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        inboxDeltaLink: parsed.inboxDeltaLink || null,
        sentDeltaLink: parsed.sentDeltaLink || null,
      };
    }
  } catch {
    // legacy plain string — ignore
  }
  return {};
}

export function serializeOutlookDeltaCursor(cursor: OutlookDeltaCursor): string {
  return JSON.stringify({
    inboxDeltaLink: cursor.inboxDeltaLink || null,
    sentDeltaLink: cursor.sentDeltaLink || null,
  });
}

function mailboxUserPath(mailboxEmail: string): string {
  return `/users/${encodeURIComponent(mailboxEmail)}`;
}

const MESSAGE_SELECT = [
  "id",
  "conversationId",
  "subject",
  "bodyPreview",
  "body",
  "from",
  "toRecipients",
  "ccRecipients",
  "bccRecipients",
  "receivedDateTime",
  "sentDateTime",
  "internetMessageId",
  "internetMessageHeaders",
  "hasAttachments",
  "isDraft",
  "isRead",
  "parentFolderId",
].join(",");

export async function fetchMicrosoftProfile(
  accessToken: string
): Promise<{ id: string; mail?: string; userPrincipalName?: string }> {
  const res = await fetch(`${GRAPH_BASE}/me`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`[outlook] Failed to load /me: ${await res.text()}`);
  }
  return res.json();
}

export async function listFolderDelta(params: {
  mailboxId: string;
  organizationId: string;
  mailboxEmail: string;
  folder: "Inbox" | "SentItems";
  deltaLink?: string | null;
}): Promise<{ messages: GraphMessage[]; deltaLink: string | null }> {
  const basePath = `${mailboxUserPath(params.mailboxEmail)}/mailFolders('${params.folder}')/messages/delta`;
  let nextUrl =
    params.deltaLink ||
    `${GRAPH_BASE}${basePath}?$select=${encodeURIComponent(MESSAGE_SELECT)}&$top=50`;

  const messages: GraphMessage[] = [];
  let deltaLink: string | null = null;
  let pages = 0;

  while (nextUrl && pages < 40) {
    pages++;
    const page = await graphFetch<{
      value?: GraphMessage[];
      "@odata.nextLink"?: string;
      "@odata.deltaLink"?: string;
    }>(params.mailboxId, params.organizationId, nextUrl);

    for (const msg of page.value || []) {
      if (msg["@removed"]) continue;
      if (msg.isDraft) continue;
      messages.push(msg);
    }

    if (page["@odata.nextLink"]) {
      nextUrl = page["@odata.nextLink"];
      continue;
    }
    deltaLink = page["@odata.deltaLink"] || null;
    break;
  }

  return { messages, deltaLink };
}

/**
 * Retrieves current Microsoft Graph delta links anchored at NOW ($deltatoken=latest)
 * for Inbox and SentItems without downloading any historical messages.
 */
export async function getLatestOutlookDeltaLinks(params: {
  mailboxId: string;
  organizationId: string;
  mailboxEmail: string;
}): Promise<OutlookDeltaCursor> {
  const fetchLatestFor = async (
    folder: "Inbox" | "SentItems"
  ): Promise<string | null> => {
    const basePath = `${mailboxUserPath(params.mailboxEmail)}/mailFolders('${folder}')/messages/delta`;
    const url = `${GRAPH_BASE}${basePath}?$deltatoken=latest&$select=${encodeURIComponent(MESSAGE_SELECT)}`;
    const page = await graphFetch<{
      "@odata.deltaLink"?: string;
    }>(params.mailboxId, params.organizationId, url);
    return page["@odata.deltaLink"] || null;
  };

  const [inboxDeltaLink, sentDeltaLink] = await Promise.all([
    fetchLatestFor("Inbox"),
    fetchLatestFor("SentItems").catch(() => null),
  ]);

  return { inboxDeltaLink, sentDeltaLink };
}

export async function getMessageAttachments(params: {
  mailboxId: string;
  organizationId: string;
  mailboxEmail: string;
  messageId: string;
}): Promise<GraphAttachment[]> {
  const data = await graphFetch<{ value?: GraphAttachment[] }>(
    params.mailboxId,
    params.organizationId,
    `${mailboxUserPath(params.mailboxEmail)}/messages/${encodeURIComponent(params.messageId)}/attachments`
  );
  return data.value || [];
}

/**
 * Send raw RFC 5322 MIME via Graph (preserves Message-ID / In-Reply-To / Thread-Index).
 */
export async function sendMicrosoftRawMime(params: {
  mailboxId: string;
  organizationId: string;
  mailboxEmail: string;
  rawMime: string;
}): Promise<{ id: string; conversationId?: string | null }> {
  const token = await getValidMicrosoftAccessToken(
    params.mailboxId,
    params.organizationId
  );
  const url = `${GRAPH_BASE}${mailboxUserPath(params.mailboxEmail)}/sendMail`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "text/plain",
    },
    body: Buffer.from(params.rawMime).toString("base64"),
  });

  if (!res.ok) {
    throw new Error(
      `[outlook] sendMail failed (${res.status}): ${await res.text()}`
    );
  }

  // Graph sendMail returns 202 with empty body — use a synthetic id for local tracking.
  return {
    id: `ms-sent-${Date.now()}`,
    conversationId: null,
  };
}

export async function createMailSubscription(params: {
  mailboxId: string;
  organizationId: string;
  mailboxEmail: string;
  notificationUrl: string;
  clientState: string;
}): Promise<GraphSubscription> {
  // Graph subscriptions max ~4230 minutes (~2.95 days) for mail
  const expirationDateTime = new Date(
    Date.now() + 2.5 * 24 * 60 * 60 * 1000
  ).toISOString();

  return graphFetch<GraphSubscription>(
    params.mailboxId,
    params.organizationId,
    "/subscriptions",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        changeType: "created,updated",
        notificationUrl: params.notificationUrl,
        resource: `${mailboxUserPath(params.mailboxEmail)}/mailFolders('Inbox')/messages`,
        expirationDateTime,
        clientState: params.clientState,
      }),
    }
  );
}

export async function renewMailSubscription(params: {
  mailboxId: string;
  organizationId: string;
  subscriptionId: string;
}): Promise<GraphSubscription> {
  const expirationDateTime = new Date(
    Date.now() + 2.5 * 24 * 60 * 60 * 1000
  ).toISOString();

  return graphFetch<GraphSubscription>(
    params.mailboxId,
    params.organizationId,
    `/subscriptions/${encodeURIComponent(params.subscriptionId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expirationDateTime }),
    }
  );
}

export async function moveMicrosoftMessage(params: {
  mailboxId: string;
  organizationId: string;
  mailboxEmail: string;
  messageId: string;
  destinationId: "deleteditems" | "inbox" | "archive";
}): Promise<void> {
  await graphFetch(
    params.mailboxId,
    params.organizationId,
    `${mailboxUserPath(params.mailboxEmail)}/messages/${encodeURIComponent(params.messageId)}/move`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ destinationId: params.destinationId }),
    }
  );
}

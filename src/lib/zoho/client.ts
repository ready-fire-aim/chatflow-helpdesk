import { eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { mailboxConnections } from "@/db/schema";
import { decryptOAuthTokens, encryptOAuthTokens } from "@/lib/crypto/tokens";

export const ZOHO_MAIL_SCOPES = [
  "ZohoMail.accounts.READ",
  "ZohoMail.messages.ALL",
  "ZohoMail.folders.READ",
  "ZohoMail.attachments.READ",
].join(",");

export type ZohoDc =
  | "com"
  | "eu"
  | "in"
  | "com.au"
  | "jp"
  | "ca"
  | "sa"
  | "uk";

export interface ZohoDeltaCursor {
  dc?: ZohoDc | string;
  accountId?: string;
  inboxFolderId?: string | null;
  sentFolderId?: string | null;
  lastInboxReceivedTime?: number | null;
  lastSentReceivedTime?: number | null;
}

export interface ZohoAccount {
  accountId: string;
  primaryEmailAddress?: string;
  displayName?: string;
  mailboxAddress?: string;
}

export interface ZohoFolder {
  folderId: string;
  folderName?: string;
  folderType?: string; // Inbox / Sent / Drafts / Spam / Trash ...
}

export interface ZohoMessageSummary {
  messageId: string;
  folderId?: string;
  subject?: string;
  fromAddress?: string;
  toAddress?: string;
  ccAddress?: string;
  bccAddress?: string;
  summary?: string;
  receivedTime?: string | number;
  sentDateInGMT?: string | number;
  hasAttachment?: boolean | number | string;
  messageId2?: string; // RFC Message-ID in some responses
  status?: string;
}

export interface ZohoMessageContent {
  content?: string;
  messageId?: string;
  subject?: string;
  fromAddress?: string;
  toAddress?: string;
  ccAddress?: string;
  bccAddress?: string;
  receivedTime?: string | number;
  summary?: string;
  header?: string;
}

function getZohoOAuthConfig() {
  const clientId = process.env.ZOHO_MAILBOX_CLIENT_ID || "";
  const clientSecret = process.env.ZOHO_MAILBOX_CLIENT_SECRET || "";
  const accountsBase = (
    process.env.ZOHO_ACCOUNTS_BASE_URL || "https://accounts.zoho.com"
  ).replace(/\/$/, "");
  return { clientId, clientSecret, accountsBase };
}

export function isZohoOAuthConfigured(): boolean {
  const { clientId, clientSecret } = getZohoOAuthConfig();
  return Boolean(
    clientId &&
      clientSecret &&
      !clientId.includes("your-zoho") &&
      !clientSecret.includes("your-zoho")
  );
}

export function dcFromAccountsHost(hostOrUrl: string): ZohoDc | string {
  try {
    const host = hostOrUrl.includes("://")
      ? new URL(hostOrUrl).host
      : hostOrUrl;
    if (host.includes("zoho.eu")) return "eu";
    if (host.includes("zoho.in")) return "in";
    if (host.includes("zoho.com.au")) return "com.au";
    if (host.includes("zoho.jp")) return "jp";
    if (host.includes("zoho.ca")) return "ca";
    if (host.includes("zoho.sa")) return "sa";
    if (host.includes("zoho.uk") || host.includes("zoho.co.uk")) return "uk";
    return "com";
  } catch {
    return "com";
  }
}

export function accountsBaseForDc(dc: string): string {
  switch (dc) {
    case "eu":
      return "https://accounts.zoho.eu";
    case "in":
      return "https://accounts.zoho.in";
    case "com.au":
      return "https://accounts.zoho.com.au";
    case "jp":
      return "https://accounts.zoho.jp";
    case "ca":
      return "https://accounts.zoho.ca";
    case "sa":
      return "https://accounts.zoho.sa";
    case "uk":
      return "https://accounts.zoho.uk";
    default:
      return "https://accounts.zoho.com";
  }
}

export function mailApiBaseForDc(dc: string): string {
  switch (dc) {
    case "eu":
      return "https://mail.zoho.eu";
    case "in":
      return "https://mail.zoho.in";
    case "com.au":
      return "https://mail.zoho.com.au";
    case "jp":
      return "https://mail.zoho.jp";
    case "ca":
      return "https://mail.zoho.ca";
    case "sa":
      return "https://mail.zoho.sa";
    case "uk":
      return "https://mail.zoho.uk";
    default:
      return "https://mail.zoho.com";
  }
}

/** Encode Zoho account + DC into providerAccountId. */
export function encodeZohoProviderAccountId(
  accountId: string,
  dc: string
): string {
  return `${dc}|${accountId}`;
}

export function decodeZohoProviderAccountId(
  raw: string | null | undefined
): { dc: string; accountId: string } | null {
  if (!raw) return null;
  const idx = raw.indexOf("|");
  if (idx <= 0) return { dc: "com", accountId: raw };
  return { dc: raw.slice(0, idx), accountId: raw.slice(idx + 1) };
}

export function getZohoAuthorizeUrl(params: {
  redirectUri: string;
  state: string;
  accountsBase?: string;
}): string {
  const { clientId, accountsBase } = getZohoOAuthConfig();
  const base = (params.accountsBase || accountsBase).replace(/\/$/, "");
  const url = new URL(`${base}/oauth/v2/auth`);
  url.searchParams.set("scope", ZOHO_MAIL_SCOPES);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", params.state);
  return url.toString();
}

export async function exchangeZohoAuthCode(params: {
  code: string;
  redirectUri: string;
  accountsBase?: string;
}): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  apiDomain?: string;
  accountsServer?: string;
  dc: string;
}> {
  const { clientId, clientSecret, accountsBase } = getZohoOAuthConfig();
  const base = (params.accountsBase || accountsBase).replace(/\/$/, "");
  const tokenRes = await fetch(`${base}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: params.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: params.redirectUri,
      grant_type: "authorization_code",
    }),
  });

  if (!tokenRes.ok) {
    throw new Error(`Zoho token exchange failed: ${await tokenRes.text()}`);
  }

  const data = await tokenRes.json();
  const accountsServer =
    (data["accounts-server"] as string | undefined) ||
    (data.accounts_server as string | undefined) ||
    base;
  const apiDomain = (data.api_domain as string | undefined) || undefined;
  const dc = dcFromAccountsHost(accountsServer);

  return {
    accessToken: data.access_token as string,
    refreshToken: data.refresh_token as string | undefined,
    expiresIn: Number(data.expires_in || 3600),
    apiDomain,
    accountsServer,
    dc,
  };
}

export async function getValidZohoAccessToken(
  mailboxId: string,
  organizationId: string,
  forceRefresh = false
): Promise<{ token: string; dc: string; accountId: string }> {
  const db = getTenantDb(organizationId);
  const [conn] = await db
    .select()
    .from(mailboxConnections)
    .where(eq(mailboxConnections.mailboxId, mailboxId))
    .limit(1);

  if (!conn) {
    throw new Error(`[zoho] No connection found for mailbox ${mailboxId}`);
  }
  if (conn.status === "disconnected") {
    throw new Error(`[zoho] Mailbox ${mailboxId} is disconnected`);
  }

  const decoded = decodeZohoProviderAccountId(conn.providerAccountId);
  const dc = decoded?.dc || "com";
  const accountId = decoded?.accountId || "";
  const { accessToken, refreshToken } = decryptOAuthTokens(conn);
  const { clientId, clientSecret } = getZohoOAuthConfig();

  const isDevSample =
    refreshToken.startsWith("1//dev-sample") ||
    accessToken.startsWith("zoho.dev-sample") ||
    !clientId;

  if (isDevSample) {
    return {
      token: accessToken || "zoho.dev-simulated-access-token",
      dc,
      accountId: accountId || "dev-account",
    };
  }

  const now = Date.now();
  const expiresAt = conn.tokenExpiresAt ? conn.tokenExpiresAt.getTime() : 0;
  const isExpiringSoon = expiresAt - now < 5 * 60 * 1000;

  if (accessToken && !isExpiringSoon && !forceRefresh) {
    return { token: accessToken, dc, accountId };
  }

  if (!refreshToken) {
    await db
      .update(mailboxConnections)
      .set({
        status: "reauth_required",
        lastError: "Zoho refresh token missing. Reauthorization required.",
        updatedAt: new Date(),
      })
      .where(eq(mailboxConnections.mailboxId, mailboxId));
    throw new Error(
      `[zoho] Refresh token missing for mailbox ${mailboxId}. Reauthorization required.`
    );
  }

  const accountsBase = accountsBaseForDc(dc);
  const refreshRes = await fetch(`${accountsBase}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "refresh_token",
    }),
  });

  if (!refreshRes.ok) {
    const errorBody = await refreshRes.text();
    await db
      .update(mailboxConnections)
      .set({
        status: "reauth_required",
        lastError: `Zoho OAuth refresh failed: ${errorBody}`,
        updatedAt: new Date(),
      })
      .where(eq(mailboxConnections.mailboxId, mailboxId));
    throw new Error(`[zoho] Token refresh failed for mailbox ${mailboxId}`);
  }

  const refreshData = await refreshRes.json();
  const newAccessToken = refreshData.access_token as string;
  const expiresInSeconds = Number(refreshData.expires_in || 3600);
  const encrypted = encryptOAuthTokens({
    accessToken: newAccessToken,
    refreshToken,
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

  return { token: newAccessToken, dc, accountId };
}

async function zohoFetch<T = unknown>(
  mailboxId: string,
  organizationId: string,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const auth = await getValidZohoAccessToken(mailboxId, organizationId);
  const url = path.startsWith("http")
    ? path
    : `${mailApiBaseForDc(auth.dc)}${path.startsWith("/") ? "" : "/"}${path}`;

  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Zoho-oauthtoken ${auth.token}`,
      Accept: "application/json",
      ...(init.headers || {}),
    },
  });

  if (res.status === 401) {
    const retryAuth = await getValidZohoAccessToken(
      mailboxId,
      organizationId,
      true
    );
    const retry = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Zoho-oauthtoken ${retryAuth.token}`,
        Accept: "application/json",
        ...(init.headers || {}),
      },
    });
    if (!retry.ok) {
      throw new Error(`[zoho] API ${retry.status}: ${await retry.text()}`);
    }
    return (await retry.json()) as T;
  }

  if (!res.ok) {
    throw new Error(`[zoho] API ${res.status}: ${await res.text()}`);
  }
  return (await res.json()) as T;
}

export function parseZohoDeltaCursor(
  raw: string | null | undefined
): ZohoDeltaCursor {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed as ZohoDeltaCursor;
  } catch {
    // ignore
  }
  return {};
}

export function serializeZohoDeltaCursor(cursor: ZohoDeltaCursor): string {
  return JSON.stringify(cursor);
}

export async function listZohoAccounts(
  accessToken: string,
  dc: string
): Promise<ZohoAccount[]> {
  const res = await fetch(`${mailApiBaseForDc(dc)}/api/accounts`, {
    headers: {
      Authorization: `Zoho-oauthtoken ${accessToken}`,
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    throw new Error(`[zoho] list accounts failed: ${await res.text()}`);
  }
  const data = await res.json();
  return (data.data || data.accounts || []) as ZohoAccount[];
}

export async function listZohoFolders(params: {
  mailboxId: string;
  organizationId: string;
  accountId: string;
}): Promise<ZohoFolder[]> {
  const data = await zohoFetch<{ data?: ZohoFolder[] }>(
    params.mailboxId,
    params.organizationId,
    `/api/accounts/${encodeURIComponent(params.accountId)}/folders`
  );
  return data.data || [];
}

export async function listZohoFolderMessages(params: {
  mailboxId: string;
  organizationId: string;
  accountId: string;
  folderId: string;
  start?: number;
  limit?: number;
  receivedTime?: number | null;
}): Promise<ZohoMessageSummary[]> {
  const search = new URLSearchParams();
  search.set("folderId", params.folderId);
  search.set("start", String(params.start ?? 1));
  search.set("limit", String(params.limit ?? 50));
  search.set("includeto", "true");
  if (params.receivedTime) {
    // Zoho supports search by received time window in some APIs; keep as soft filter client-side too
    search.set("receivedTime", String(params.receivedTime));
  }

  const data = await zohoFetch<{ data?: ZohoMessageSummary[] }>(
    params.mailboxId,
    params.organizationId,
    `/api/accounts/${encodeURIComponent(params.accountId)}/messages/view?${search.toString()}`
  );
  return data.data || [];
}

export async function getZohoMessageContent(params: {
  mailboxId: string;
  organizationId: string;
  accountId: string;
  folderId: string;
  messageId: string;
}): Promise<ZohoMessageContent> {
  const data = await zohoFetch<{ data?: ZohoMessageContent }>(
    params.mailboxId,
    params.organizationId,
    `/api/accounts/${encodeURIComponent(params.accountId)}/folders/${encodeURIComponent(params.folderId)}/messages/${encodeURIComponent(params.messageId)}/content`
  );
  return data.data || {};
}

export async function getZohoMessageAttachmentInfo(params: {
  mailboxId: string;
  organizationId: string;
  accountId: string;
  folderId: string;
  messageId: string;
}): Promise<
  Array<{
    attachmentId?: string;
    attachmentName?: string;
    attachmentSize?: number;
    contentType?: string;
  }>
> {
  try {
    const data = await zohoFetch<{
      data?: Array<{
        attachmentId?: string;
        attachmentName?: string;
        attachmentSize?: number;
        contentType?: string;
      }>;
    }>(
      params.mailboxId,
      params.organizationId,
      `/api/accounts/${encodeURIComponent(params.accountId)}/folders/${encodeURIComponent(params.folderId)}/messages/${encodeURIComponent(params.messageId)}/attachmentinfo`
    );
    return data.data || [];
  } catch {
    return [];
  }
}

export async function downloadZohoAttachment(params: {
  mailboxId: string;
  organizationId: string;
  accountId: string;
  folderId: string;
  messageId: string;
  attachmentId: string;
}): Promise<Buffer> {
  const auth = await getValidZohoAccessToken(
    params.mailboxId,
    params.organizationId
  );
  const url = `${mailApiBaseForDc(auth.dc)}/api/accounts/${encodeURIComponent(params.accountId)}/folders/${encodeURIComponent(params.folderId)}/messages/${encodeURIComponent(params.messageId)}/attachments/${encodeURIComponent(params.attachmentId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Zoho-oauthtoken ${auth.token}` },
  });
  if (!res.ok) {
    throw new Error(`[zoho] attachment download failed: ${await res.text()}`);
  }
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

export interface ZohoUploadedAttachmentRef {
  storeName: string;
  attachmentName: string;
  attachmentPath: string;
}

export async function uploadZohoAttachment(params: {
  mailboxId: string;
  organizationId: string;
  accountId: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<ZohoUploadedAttachmentRef | null> {
  try {
    const auth = await getValidZohoAccessToken(
      params.mailboxId,
      params.organizationId
    );
    const form = new FormData();
    const blob = new Blob([new Uint8Array(params.buffer)], {
      type: params.mimeType || "application/octet-stream",
    });
    form.append("attach", blob, params.fileName || "attachment");

    const url = `${mailApiBaseForDc(auth.dc)}/api/accounts/${encodeURIComponent(params.accountId)}/messages/attachments?uploadType=multipart`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Zoho-oauthtoken ${auth.token}`,
        Accept: "application/json",
      },
      body: form,
    });
    if (!res.ok) {
      return null;
    }
    const json = (await res.json()) as {
      data?: ZohoUploadedAttachmentRef | ZohoUploadedAttachmentRef[];
    };
    const item = Array.isArray(json.data) ? json.data[0] : json.data;
    if (
      item &&
      item.storeName &&
      item.attachmentName &&
      item.attachmentPath
    ) {
      return {
        storeName: item.storeName,
        attachmentName: item.attachmentName,
        attachmentPath: item.attachmentPath,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Send via Zoho Mail REST API (HTML body + uploaded attachments).
 */
export async function sendZohoMail(params: {
  mailboxId: string;
  organizationId: string;
  accountId: string;
  fromAddress: string;
  toAddress: string;
  ccAddress?: string;
  bccAddress?: string;
  subject: string;
  htmlContent: string;
  inReplyTo?: string | null;
  attachments?: ZohoUploadedAttachmentRef[];
}): Promise<{ id: string }> {
  const body: Record<string, unknown> = {
    fromAddress: params.fromAddress,
    toAddress: params.toAddress,
    subject: params.subject,
    content: params.htmlContent,
    mailFormat: "html",
  };
  if (params.ccAddress) body.ccAddress = params.ccAddress;
  if (params.bccAddress) body.bccAddress = params.bccAddress;
  if (params.inReplyTo) body.inReplyTo = params.inReplyTo;
  if (params.attachments && params.attachments.length > 0) {
    body.attachments = params.attachments;
  }

  const data = await zohoFetch<{ data?: { messageId?: string } }>(
    params.mailboxId,
    params.organizationId,
    `/api/accounts/${encodeURIComponent(params.accountId)}/messages`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }
  );

  return { id: data.data?.messageId || `zoho-sent-${Date.now()}` };
}

export function findInboxFolder(folders: ZohoFolder[]): ZohoFolder | undefined {
  return (
    folders.find((f) => (f.folderType || "").toLowerCase() === "inbox") ||
    folders.find((f) => (f.folderName || "").toLowerCase() === "inbox")
  );
}

export function findSentFolder(folders: ZohoFolder[]): ZohoFolder | undefined {
  return (
    folders.find((f) => (f.folderType || "").toLowerCase() === "sent") ||
    folders.find((f) =>
      ["sent", "sent items", "sent mail"].includes(
        (f.folderName || "").toLowerCase()
      )
    )
  );
}

export function zohoTimeToMs(value: string | number | undefined): number {
  if (value == null) return Date.now();
  if (typeof value === "number") {
    return value < 1e12 ? value * 1000 : value;
  }
  const asNum = Number(value);
  if (!Number.isNaN(asNum) && value.trim() !== "") {
    return asNum < 1e12 ? asNum * 1000 : asNum;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

import { createHash, randomBytes } from "crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import {
  mailboxConnections,
  mailboxes,
  organizations,
  verificationTokens,
  type MailboxProvider,
} from "@/db/schema";

const IDENTIFIER_PREFIX = "mailbox_connect:";

export type VerifiedMailboxConnectToken =
  | {
      ok: true;
      orgId: string;
      orgName: string;
      mailboxId: string;
      provider: MailboxProvider;
      mailboxName: string;
      mailboxEmail: string;
      aliases: string[];
      connectionStatus: string;
      expiresAt: Date;
    }
  | {
      ok: false;
      reason: "invalid_or_used" | "expired" | "mailbox_not_found";
    };

function hashConnectToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function normalizeEmailForComparison(email: string): string {
  const cleaned = email.trim().toLowerCase();
  const atIdx = cleaned.lastIndexOf("@");
  if (atIdx <= 0) return cleaned;
  const local = cleaned.slice(0, atIdx);
  const domain = cleaned.slice(atIdx + 1);
  if (domain === "googlemail.com") {
    return `${local}@gmail.com`;
  }
  return cleaned;
}

/**
 * Checks whether the OAuth-authenticated email matches the intended mailbox email
 * (or one of its configured aliases). Treats @googlemail.com and @gmail.com as equivalent.
 */
export function doesAuthorizedEmailMatchMailbox(params: {
  authorizedEmail: string;
  mailboxEmail: string;
  aliases?: string[] | null;
}): boolean {
  const actual = normalizeEmailForComparison(params.authorizedEmail);
  if (!actual || !actual.includes("@")) return false;

  const expected = normalizeEmailForComparison(params.mailboxEmail);
  if (actual === expected) return true;

  if (Array.isArray(params.aliases)) {
    for (const alias of params.aliases) {
      if (
        typeof alias === "string" &&
        normalizeEmailForComparison(alias) === actual
      ) {
        return true;
      }
    }
  }

  return false;
}

export function getProviderConnectEndpoint(provider: string): string {
  if (provider === "outlook_oauth") return "/api/mailboxes/connect/microsoft";
  if (provider === "zoho_oauth") return "/api/mailboxes/connect/zoho";
  return "/api/mailboxes/connect/google";
}

export function getProviderHumanName(provider: string): string {
  if (provider === "outlook_oauth") return "Microsoft 365 / Outlook";
  if (provider === "zoho_oauth") return "Zoho Mail";
  return "Google Workspace / Gmail";
}

/**
 * Mints a single-use, 24-hour cross-profile authorization token for a mailbox.
 * Revokes any previously unconsumed connect tokens for the same mailbox.
 */
export async function createMailboxConnectToken(params: {
  orgId: string;
  mailboxId: string;
  provider: MailboxProvider | string;
  ttlHours?: number;
}): Promise<{ rawToken: string; expiresAt: Date }> {
  const ttlHours = params.ttlHours ?? 24;
  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashConnectToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000);
  const identifierPrefixForMailbox = `${IDENTIFIER_PREFIX}${params.orgId}:${params.mailboxId}:`;
  const identifier = `${identifierPrefixForMailbox}${params.provider}`;
  const candidateIdentifiers = Array.from(
    new Set([
      "gmail_oauth",
      "outlook_oauth",
      "zoho_oauth",
      String(params.provider),
    ])
  ).map((p) => `${identifierPrefixForMailbox}${p}`);

  // Revoke any prior unused connect links for this mailbox (avoid D1 50-byte LIKE limit)
  await publicDb
    .delete(verificationTokens)
    .where(inArray(verificationTokens.identifier, candidateIdentifiers));

  await publicDb.insert(verificationTokens).values({
    identifier,
    token: tokenHash,
    expires: expiresAt,
  });

  return { rawToken, expiresAt };
}

/**
 * Validates a raw connect token without consuming it so the pre-flight page and
 * OAuth start/retry flow can inspect mailbox metadata without an hs_session cookie.
 */
export async function verifyMailboxConnectToken(
  rawToken: string | null | undefined
): Promise<VerifiedMailboxConnectToken> {
  if (
    !rawToken ||
    typeof rawToken !== "string" ||
    rawToken.length < 20 ||
    rawToken.length > 200
  ) {
    return { ok: false, reason: "invalid_or_used" };
  }

  const tokenHash = hashConnectToken(rawToken.trim());

  const [tokenRow] = await publicDb
    .select()
    .from(verificationTokens)
    .where(eq(verificationTokens.token, tokenHash))
    .limit(1);

  if (!tokenRow || !tokenRow.identifier.startsWith(IDENTIFIER_PREFIX)) {
    return { ok: false, reason: "invalid_or_used" };
  }

  if (tokenRow.expires.getTime() <= Date.now()) {
    await publicDb
      .delete(verificationTokens)
      .where(eq(verificationTokens.token, tokenHash));
    return { ok: false, reason: "expired" };
  }

  const rest = tokenRow.identifier.slice(IDENTIFIER_PREFIX.length);
  const parts = rest.split(":");
  if (parts.length < 3) {
    return { ok: false, reason: "invalid_or_used" };
  }

  const [orgId, mailboxId, providerRaw] = parts;
  if (!orgId || !mailboxId) {
    return { ok: false, reason: "invalid_or_used" };
  }

  const [orgRow] = await publicDb
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (!orgRow) {
    return { ok: false, reason: "mailbox_not_found" };
  }

  const tenantDb = getTenantDb(orgId);
  const [mbRow] = await tenantDb
    .select({
      id: mailboxes.id,
      name: mailboxes.name,
      email: mailboxes.email,
      aliases: mailboxes.aliases,
      isActive: mailboxes.isActive,
      provider: mailboxConnections.provider,
      connectionStatus: mailboxConnections.status,
    })
    .from(mailboxes)
    .leftJoin(
      mailboxConnections,
      eq(mailboxes.id, mailboxConnections.mailboxId)
    )
    .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.organizationId, orgId)))
    .limit(1);

  if (!mbRow || !mbRow.isActive) {
    return { ok: false, reason: "mailbox_not_found" };
  }

  const resolvedProvider = (mbRow.provider ||
    providerRaw ||
    "gmail_oauth") as MailboxProvider;

  return {
    ok: true,
    orgId,
    orgName: orgRow.name,
    mailboxId: mbRow.id,
    provider: resolvedProvider,
    mailboxName: mbRow.name,
    mailboxEmail: mbRow.email,
    aliases: Array.isArray(mbRow.aliases) ? mbRow.aliases : [],
    connectionStatus: mbRow.connectionStatus || "pending_setup",
    expiresAt: tokenRow.expires,
  };
}

/**
 * Marks a connect token as consumed once OAuth token exchange & email match succeed.
 */
export async function consumeMailboxConnectToken(
  rawToken: string | null | undefined
): Promise<void> {
  if (!rawToken || typeof rawToken !== "string") return;
  const tokenHash = hashConnectToken(rawToken.trim());
  await publicDb
    .delete(verificationTokens)
    .where(eq(verificationTokens.token, tokenHash));
}

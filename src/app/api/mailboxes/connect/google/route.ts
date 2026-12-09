import { NextRequest, NextResponse } from "next/server";
import { createHmac, randomBytes } from "crypto";
import { eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { mailboxes, mailboxConnections } from "@/db/schema";
import { encryptOAuthTokens } from "@/lib/crypto/tokens";
import { getServerSession } from "@/lib/auth-session";
import { emitDomainEvent } from "@/lib/events/outbox";
import { recordAuditLog } from "@/lib/audit";
import { resolvePublicOrigin } from "@/lib/public-origin";
import { verifyMailboxConnectToken } from "@/lib/mailbox/connect-token";
import { getEnvVar } from "@/cloudflare/env";

function getOAuthStateSecret(): string {
  return (
    getEnvVar("ENCRYPTION_MASTER_KEY") ||
    getEnvVar("AUTH_SECRET") ||
    "dev-secret-key-storage-32-chars-min"
  );
}

export async function GET(request: NextRequest) {
  const publicOrigin = resolvePublicOrigin(request);
  const rawConnectToken =
    request.nextUrl.searchParams.get("connectToken")?.trim() || "";

  let orgId = "11111111-1111-4111-8111-111111111111";
  let mailboxId = request.nextUrl.searchParams.get("mailboxId") || "";
  let loginHint = "";

  if (rawConnectToken) {
    const verified = await verifyMailboxConnectToken(rawConnectToken);
    if (!verified.ok) {
      return NextResponse.redirect(
        new URL(`/connect/mailbox/${encodeURIComponent(rawConnectToken)}`, publicOrigin)
      );
    }
    orgId = verified.orgId;
    mailboxId = verified.mailboxId;
    loginHint = verified.mailboxEmail;
  } else {
    const session = await getServerSession();
    orgId = session?.organizationId || orgId;
  }

  const session = rawConnectToken ? null : await getServerSession();
  const db = getTenantDb(orgId);
  const simulateParam = request.nextUrl.searchParams.get("simulate") === "true";
  const clientId =
    getEnvVar("GOOGLE_MAILBOX_CLIENT_ID") ||
    getEnvVar("GOOGLE_CLIENT_ID") ||
    "";

  const isPlaceholder =
    !clientId ||
    clientId.includes("your-google-oauth-client-id") ||
    clientId.includes("your-google-mailbox-client-id") ||
    clientId === "";

  // 1. If explicit simulation requested or dev fallback is chosen:
  if (simulateParam && mailboxId) {
    const [mb] = await db
      .select()
      .from(mailboxes)
      .where(eq(mailboxes.id, mailboxId))
      .limit(1);

    if (mb) {
      const fakeAccessToken = `ya29.dev-sample-${randomBytes(12).toString("hex")}`;
      const fakeRefreshToken = `1//dev-sample-${randomBytes(24).toString("hex")}`;
      const encrypted = encryptOAuthTokens({
        accessToken: fakeAccessToken,
        refreshToken: fakeRefreshToken,
      });
      const defaultScopes = [
        "openid",
        "https://www.googleapis.com/auth/userinfo.email",
        "https://www.googleapis.com/auth/gmail.modify",
      ];

      await db
        .insert(mailboxConnections)
        .values({
          organizationId: mb.organizationId,
          mailboxId: mb.id,
          provider: "gmail_oauth",
          googleEmail: mb.email,
          encryptedAccessToken: encrypted.encryptedAccessToken,
          encryptedRefreshToken: encrypted.encryptedRefreshToken,
          tokenIv: encrypted.tokenIv,
          tokenAuthTag: encrypted.tokenAuthTag,
          scopes: defaultScopes,
          tokenExpiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000),
          status: "connected",
        })
        .onConflictDoUpdate({
          target: mailboxConnections.mailboxId,
          set: {
            provider: "gmail_oauth",
            googleEmail: mb.email,
            encryptedAccessToken: encrypted.encryptedAccessToken,
            encryptedRefreshToken: encrypted.encryptedRefreshToken,
            tokenIv: encrypted.tokenIv,
            tokenAuthTag: encrypted.tokenAuthTag,
            scopes: defaultScopes,
            tokenExpiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000),
            status: "connected",
            updatedAt: new Date(),
          },
        });

      await db
        .update(mailboxes)
        .set({ isActive: true, updatedAt: new Date() })
        .where(eq(mailboxes.id, mailboxId));

      await emitDomainEvent(db, {
        organizationId: mb.organizationId,
        eventType: "mailbox.connected",
        mailboxId: mb.id,
        payload: { mailboxId: mb.id, email: mb.email, mode: "dev_simulation" },
      });

      await recordAuditLog({
        organizationId: mb.organizationId,
        actorUserId: session?.userId || null,
        action: "mailbox.connected",
        entityType: "mailbox",
        entityId: mb.id,
        metadata: { email: mb.email, provider: "google_workspace_dev" },
      });

      const returnUrl = new URL("/settings", publicOrigin);
      returnUrl.searchParams.set("tab", "mailboxes");
      returnUrl.searchParams.set("connected", "success");
      return NextResponse.redirect(returnUrl);
    }
  }

  // 2. If live Google OAuth credentials are present, redirect to Google OAuth 2.0 consent
  if (!isPlaceholder) {
    const configuredRedirectUri = getEnvVar("GOOGLE_MAILBOX_REDIRECT_URI");
    const redirectUri =
      configuredRedirectUri && !configuredRedirectUri.includes("your-subdomain")
        ? configuredRedirectUri
        : `${publicOrigin}/api/mailboxes/callback/google`;

    const stateData = JSON.stringify({
      orgId,
      mailboxId,
      redirectUri,
      connectToken: rawConnectToken || undefined,
      nonce: randomBytes(16).toString("hex"),
      ts: Date.now(),
    });
    const stateSig = createHmac("sha256", getOAuthStateSecret()).update(stateData).digest("hex");
    const stateParam = Buffer.from(JSON.stringify({ data: stateData, sig: stateSig })).toString("base64url");

    const googleAuthUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    googleAuthUrl.searchParams.set("client_id", clientId);
    googleAuthUrl.searchParams.set("redirect_uri", redirectUri);
    googleAuthUrl.searchParams.set("response_type", "code");
    googleAuthUrl.searchParams.set(
      "scope",
      "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.modify"
    );
    googleAuthUrl.searchParams.set("access_type", "offline");
    googleAuthUrl.searchParams.set("prompt", rawConnectToken ? "select_account consent" : "consent");
    if (loginHint) {
      googleAuthUrl.searchParams.set("login_hint", loginHint);
    }
    googleAuthUrl.searchParams.set("state", stateParam);

    return NextResponse.redirect(googleAuthUrl.toString());
  }

  // 3. Fallback when Google OAuth credentials are not configured yet
  if (rawConnectToken) {
    return NextResponse.redirect(
      new URL(
        `/connect/mailbox/${encodeURIComponent(rawConnectToken)}?setup=required`,
        publicOrigin
      )
    );
  }
  const returnUrl = new URL("/settings", publicOrigin);
  returnUrl.searchParams.set("tab", "mailboxes");
  returnUrl.searchParams.set("google_oauth", "setup_required");
  if (mailboxId) returnUrl.searchParams.set("mailboxId", mailboxId);
  return NextResponse.redirect(returnUrl);
}


import { NextRequest, NextResponse } from "next/server";
import { createHmac, randomBytes } from "crypto";
import { eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { mailboxes, mailboxConnections } from "@/db/schema";
import { encryptOAuthTokens } from "@/lib/crypto/tokens";
import { getServerSession } from "@/lib/auth-session";
import { emitDomainEvent } from "@/lib/events/outbox";
import { recordAuditLog } from "@/lib/audit";
import {
  getMicrosoftAuthorizeUrl,
  isMicrosoftOAuthConfigured,
} from "@/lib/outlook/client";
import { resolvePublicOrigin } from "@/lib/public-origin";
import { verifyMailboxConnectToken } from "@/lib/mailbox/connect-token";

const SECRET =
  process.env.ENCRYPTION_MASTER_KEY ||
  process.env.AUTH_SECRET ||
  "dev-secret-key-storage-32-chars-min";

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
        new URL(
          `/connect/mailbox/${encodeURIComponent(rawConnectToken)}`,
          publicOrigin
        )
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

  if (simulateParam && mailboxId) {
    const [mb] = await db
      .select()
      .from(mailboxes)
      .where(eq(mailboxes.id, mailboxId))
      .limit(1);

    if (mb) {
      const fakeAccessToken = `ewA.dev-sample-${randomBytes(12).toString("hex")}`;
      const fakeRefreshToken = `1//dev-sample-ms-${randomBytes(24).toString("hex")}`;
      const encrypted = encryptOAuthTokens({
        accessToken: fakeAccessToken,
        refreshToken: fakeRefreshToken,
      });
      const defaultScopes = [
        "openid",
        "profile",
        "email",
        "offline_access",
        "User.Read",
        "Mail.ReadWrite",
        "Mail.Send",
      ];

      await db
        .insert(mailboxConnections)
        .values({
          organizationId: mb.organizationId,
          mailboxId: mb.id,
          provider: "outlook_oauth",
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
            provider: "outlook_oauth",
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
        payload: {
          mailboxId: mb.id,
          email: mb.email,
          mode: "dev_simulation",
          provider: "outlook_oauth",
        },
      });

      await recordAuditLog({
        organizationId: mb.organizationId,
        actorUserId: session?.userId || null,
        action: "mailbox.connected",
        entityType: "mailbox",
        entityId: mb.id,
        metadata: { email: mb.email, provider: "outlook_oauth_dev" },
      });

      const returnUrl = new URL("/settings", publicOrigin);
      returnUrl.searchParams.set("tab", "mailboxes");
      returnUrl.searchParams.set("connected", "success");
      return NextResponse.redirect(returnUrl);
    }
  }

  if (isMicrosoftOAuthConfigured()) {
    const configuredRedirectUri = process.env.MICROSOFT_MAILBOX_REDIRECT_URI;
    const redirectUri =
      configuredRedirectUri &&
      !configuredRedirectUri.includes("your-subdomain")
        ? configuredRedirectUri
        : `${publicOrigin}/api/mailboxes/callback/microsoft`;

    const stateData = JSON.stringify({
      orgId,
      mailboxId,
      redirectUri,
      connectToken: rawConnectToken || undefined,
      nonce: randomBytes(16).toString("hex"),
      ts: Date.now(),
    });
    const stateSig = createHmac("sha256", SECRET)
      .update(stateData)
      .digest("hex");
    const stateParam = Buffer.from(
      JSON.stringify({ data: stateData, sig: stateSig })
    ).toString("base64url");

    return NextResponse.redirect(
      getMicrosoftAuthorizeUrl({ redirectUri, state: stateParam, loginHint: loginHint || undefined })
    );
  }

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
  returnUrl.searchParams.set("microsoft_oauth", "setup_required");
  if (mailboxId) returnUrl.searchParams.set("mailboxId", mailboxId);
  return NextResponse.redirect(returnUrl);
}

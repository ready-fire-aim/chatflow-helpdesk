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
  encodeZohoProviderAccountId,
  getZohoAuthorizeUrl,
  isZohoOAuthConfigured,
} from "@/lib/zoho/client";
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
  } else {
    const session = await getServerSession();
    orgId = session?.organizationId || orgId;
  }

  const session = rawConnectToken ? null : await getServerSession();
  const db = getTenantDb(orgId);
  const simulateParam = request.nextUrl.searchParams.get("simulate") === "true";
  const accountsBase =
    process.env.ZOHO_ACCOUNTS_BASE_URL || "https://accounts.zoho.com";

  if (simulateParam && mailboxId) {
    const [mb] = await db
      .select()
      .from(mailboxes)
      .where(eq(mailboxes.id, mailboxId))
      .limit(1);

    if (mb) {
      const fakeAccessToken = `zoho.dev-sample-${randomBytes(12).toString("hex")}`;
      const fakeRefreshToken = `1//dev-sample-zoho-${randomBytes(24).toString("hex")}`;
      const encrypted = encryptOAuthTokens({
        accessToken: fakeAccessToken,
        refreshToken: fakeRefreshToken,
      });

      await db
        .insert(mailboxConnections)
        .values({
          organizationId: mb.organizationId,
          mailboxId: mb.id,
          provider: "zoho_oauth",
          googleEmail: mb.email,
          providerAccountId: encodeZohoProviderAccountId("dev-account", "com"),
          encryptedAccessToken: encrypted.encryptedAccessToken,
          encryptedRefreshToken: encrypted.encryptedRefreshToken,
          tokenIv: encrypted.tokenIv,
          tokenAuthTag: encrypted.tokenAuthTag,
          scopes: [
            "ZohoMail.accounts.READ",
            "ZohoMail.messages.ALL",
            "ZohoMail.folders.READ",
            "ZohoMail.attachments.READ",
          ],
          tokenExpiresAt: new Date(Date.now() + 30 * 24 * 3600 * 1000),
          status: "connected",
        })
        .onConflictDoUpdate({
          target: mailboxConnections.mailboxId,
          set: {
            provider: "zoho_oauth",
            googleEmail: mb.email,
            providerAccountId: encodeZohoProviderAccountId("dev-account", "com"),
            encryptedAccessToken: encrypted.encryptedAccessToken,
            encryptedRefreshToken: encrypted.encryptedRefreshToken,
            tokenIv: encrypted.tokenIv,
            tokenAuthTag: encrypted.tokenAuthTag,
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
          provider: "zoho_oauth",
        },
      });

      await recordAuditLog({
        organizationId: mb.organizationId,
        actorUserId: session?.userId || null,
        action: "mailbox.connected",
        entityType: "mailbox",
        entityId: mb.id,
        metadata: { email: mb.email, provider: "zoho_oauth_dev" },
      });

      const returnUrl = new URL("/settings", publicOrigin);
      returnUrl.searchParams.set("tab", "mailboxes");
      returnUrl.searchParams.set("connected", "success");
      return NextResponse.redirect(returnUrl);
    }
  }

  if (isZohoOAuthConfigured()) {
    const configuredRedirectUri = process.env.ZOHO_MAILBOX_REDIRECT_URI;
    const redirectUri =
      configuredRedirectUri &&
      !configuredRedirectUri.includes("your-subdomain")
        ? configuredRedirectUri
        : `${publicOrigin}/api/mailboxes/callback/zoho`;

    const stateData = JSON.stringify({
      orgId,
      mailboxId,
      redirectUri,
      accountsBase,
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
      getZohoAuthorizeUrl({
        redirectUri,
        state: stateParam,
        accountsBase,
      })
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
  returnUrl.searchParams.set("zoho_oauth", "setup_required");
  if (mailboxId) returnUrl.searchParams.set("mailboxId", mailboxId);
  return NextResponse.redirect(returnUrl);
}

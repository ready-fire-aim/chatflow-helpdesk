import { NextRequest, NextResponse } from "next/server";
import { createHmac } from "crypto";
import { eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { mailboxConnections, mailboxes } from "@/db/schema";
import { encryptOAuthTokens } from "@/lib/crypto/tokens";
import { recordAuditLog } from "@/lib/audit";
import { emitDomainEvent } from "@/lib/events/outbox";
import {
  encodeZohoProviderAccountId,
  exchangeZohoAuthCode,
  listZohoAccounts,
  ZOHO_MAIL_SCOPES,
} from "@/lib/zoho/client";
import { enqueueTenantJob } from "@/workers/boss";
import { startBackgroundZohoSync } from "@/workers/zoho-sync";
import { QUEUE_NAMES } from "@/workers/queues";
import { resolvePublicOrigin } from "@/lib/public-origin";

const SECRET =
  process.env.ENCRYPTION_MASTER_KEY ||
  process.env.AUTH_SECRET ||
  "dev-secret-key-storage-32-chars-min";

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const code = searchParams.get("code");
  const error = searchParams.get("error");
  const stateParam = searchParams.get("state");
  const location = searchParams.get("location") || searchParams.get("accounts-server");
  const publicOrigin = resolvePublicOrigin(request);

  if (error || !code || !stateParam) {
    return NextResponse.redirect(
      new URL(
        `/settings?tab=mailboxes&error=${encodeURIComponent(
          error || "oauth_cancelled"
        )}`,
        publicOrigin
      )
    );
  }

  try {
    const parsedStateWrapper = JSON.parse(
      Buffer.from(stateParam, "base64url").toString("utf8")
    );
    const expectedSig = createHmac("sha256", SECRET)
      .update(parsedStateWrapper.data)
      .digest("hex");

    if (parsedStateWrapper.sig !== expectedSig) {
      return NextResponse.redirect(
        new URL(
          "/settings?tab=mailboxes&error=invalid_oauth_state",
          publicOrigin
        )
      );
    }

    const stateObj = JSON.parse(parsedStateWrapper.data);
    const {
      orgId,
      mailboxId,
      redirectUri: stateRedirectUri,
      accountsBase: stateAccountsBase,
    } = stateObj;
    const db = getTenantDb(orgId);

    const configuredRedirectUri = process.env.ZOHO_MAILBOX_REDIRECT_URI;
    const redirectUri =
      stateRedirectUri ||
      (configuredRedirectUri &&
      !configuredRedirectUri.includes("your-subdomain")
        ? configuredRedirectUri
        : `${publicOrigin}/api/mailboxes/callback/zoho`);

    const accountsBase =
      (location && location.startsWith("http")
        ? location
        : stateAccountsBase) ||
      process.env.ZOHO_ACCOUNTS_BASE_URL ||
      "https://accounts.zoho.com";

    const tokenData = await exchangeZohoAuthCode({
      code,
      redirectUri,
      accountsBase,
    });

    const accounts = await listZohoAccounts(
      tokenData.accessToken,
      tokenData.dc
    );
    const primary = accounts[0];
    if (!primary?.accountId) {
      return NextResponse.redirect(
        new URL(
          "/settings?tab=mailboxes&error=zoho_no_account",
          publicOrigin
        )
      );
    }

    const accountEmail = (
      primary.primaryEmailAddress ||
      primary.mailboxAddress ||
      "unknown@zoho.com"
    )
      .trim()
      .toLowerCase();

    const encrypted = encryptOAuthTokens({
      accessToken: tokenData.accessToken,
      refreshToken: tokenData.refreshToken || "",
    });
    const tokenExpiresAt = new Date(Date.now() + tokenData.expiresIn * 1000);
    const providerAccountId = encodeZohoProviderAccountId(
      String(primary.accountId),
      tokenData.dc
    );

    if (mailboxId) {
      await db
        .insert(mailboxConnections)
        .values({
          organizationId: orgId,
          mailboxId,
          provider: "zoho_oauth",
          googleEmail: accountEmail,
          providerAccountId,
          encryptedAccessToken: encrypted.encryptedAccessToken,
          encryptedRefreshToken: encrypted.encryptedRefreshToken,
          tokenIv: encrypted.tokenIv,
          tokenAuthTag: encrypted.tokenAuthTag,
          scopes: ZOHO_MAIL_SCOPES.split(","),
          tokenExpiresAt,
          status: "connected",
          lastError: null,
        })
        .onConflictDoUpdate({
          target: mailboxConnections.mailboxId,
          set: {
            provider: "zoho_oauth",
            googleEmail: accountEmail,
            providerAccountId,
            encryptedAccessToken: encrypted.encryptedAccessToken,
            encryptedRefreshToken: encrypted.encryptedRefreshToken,
            tokenIv: encrypted.tokenIv,
            tokenAuthTag: encrypted.tokenAuthTag,
            scopes: ZOHO_MAIL_SCOPES.split(","),
            tokenExpiresAt,
            status: "connected",
            lastError: null,
            updatedAt: new Date(),
          },
        });

      await db
        .update(mailboxes)
        .set({
          email: accountEmail,
          isActive: true,
          updatedAt: new Date(),
        })
        .where(eq(mailboxes.id, mailboxId));

      try {
        await enqueueTenantJob(QUEUE_NAMES.ZOHO_SYNC, {
          organizationId: orgId,
          mailboxId,
          mode: "initial",
          source: "zoho_oauth_callback",
        });
      } catch {
        startBackgroundZohoSync({
          organizationId: orgId,
          mailboxId,
          mode: "initial",
          source: "zoho_oauth_callback",
        });
      }

      await emitDomainEvent(db, {
        organizationId: orgId,
        eventType: "mailbox.connected",
        mailboxId,
        payload: {
          mailboxId,
          email: accountEmail,
          provider: "zoho_oauth",
          dc: tokenData.dc,
        },
      });

      await recordAuditLog({
        organizationId: orgId,
        actorUserId: null,
        action: "mailbox.connected",
        entityType: "mailbox",
        entityId: mailboxId,
        metadata: {
          email: accountEmail,
          provider: "zoho_oauth",
          dc: tokenData.dc,
        },
      });
    }

    return NextResponse.redirect(
      new URL("/settings?tab=mailboxes&connected=success", publicOrigin)
    );
  } catch (err) {
    console.error("[zoho-callback] OAuth callback failed:", err);
    return NextResponse.redirect(
      new URL(
        "/settings?tab=mailboxes&error=zoho_oauth_exception",
        publicOrigin
      )
    );
  }
}

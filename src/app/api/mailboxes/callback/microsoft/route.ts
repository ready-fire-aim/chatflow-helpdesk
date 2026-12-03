import { NextRequest, NextResponse } from "next/server";
import { createHmac } from "crypto";
import { eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { gmailWatchStates, mailboxConnections, mailboxes } from "@/db/schema";
import { encryptOAuthTokens } from "@/lib/crypto/tokens";
import { recordAuditLog } from "@/lib/audit";
import { emitDomainEvent } from "@/lib/events/outbox";
import {
  createMailSubscription,
  exchangeMicrosoftAuthCode,
  fetchMicrosoftProfile,
} from "@/lib/outlook/client";
import { enqueueTenantJob } from "@/workers/boss";
import { startBackgroundOutlookSync } from "@/workers/outlook-sync";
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
    const { orgId, mailboxId, redirectUri: stateRedirectUri } = stateObj;
    const db = getTenantDb(orgId);

    const configuredRedirectUri = process.env.MICROSOFT_MAILBOX_REDIRECT_URI;
    const redirectUri =
      stateRedirectUri ||
      (configuredRedirectUri &&
      !configuredRedirectUri.includes("your-subdomain")
        ? configuredRedirectUri
        : `${publicOrigin}/api/mailboxes/callback/microsoft`);

    const tokenData = await exchangeMicrosoftAuthCode({ code, redirectUri });
    const profile = await fetchMicrosoftProfile(tokenData.accessToken);
    const accountEmail = (
      profile.mail ||
      profile.userPrincipalName ||
      "unknown@outlook.com"
    )
      .trim()
      .toLowerCase();

    const encrypted = encryptOAuthTokens({
      accessToken: tokenData.accessToken,
      refreshToken: tokenData.refreshToken || "",
    });
    const tokenExpiresAt = new Date(Date.now() + tokenData.expiresIn * 1000);
    const grantedScopes =
      typeof tokenData.scope === "string" && tokenData.scope.trim().length > 0
        ? tokenData.scope.trim().split(/\s+/)
        : [
            "openid",
            "profile",
            "email",
            "offline_access",
            "User.Read",
            "Mail.ReadWrite",
            "Mail.Send",
          ];

    if (mailboxId) {
      const [existingMailbox] = await db
        .select({ email: mailboxes.email })
        .from(mailboxes)
        .where(eq(mailboxes.id, mailboxId))
        .limit(1);

      // Preserve configured shared mailbox email (e.g. support@company.com) if already set;
      // otherwise default to the signed-in Microsoft user's primary mail.
      const targetMailboxEmail = (
        existingMailbox?.email?.trim() || accountEmail
      ).toLowerCase();

      await db
        .insert(mailboxConnections)
        .values({
          organizationId: orgId,
          mailboxId,
          provider: "outlook_oauth",
          googleEmail: targetMailboxEmail,
          providerAccountId: profile.id,
          encryptedAccessToken: encrypted.encryptedAccessToken,
          encryptedRefreshToken: encrypted.encryptedRefreshToken,
          tokenIv: encrypted.tokenIv,
          tokenAuthTag: encrypted.tokenAuthTag,
          scopes: grantedScopes,
          tokenExpiresAt,
          status: "connected",
          lastError: null,
        })
        .onConflictDoUpdate({
          target: mailboxConnections.mailboxId,
          set: {
            provider: "outlook_oauth",
            googleEmail: targetMailboxEmail,
            providerAccountId: profile.id,
            encryptedAccessToken: encrypted.encryptedAccessToken,
            encryptedRefreshToken: encrypted.encryptedRefreshToken,
            tokenIv: encrypted.tokenIv,
            tokenAuthTag: encrypted.tokenAuthTag,
            scopes: grantedScopes,
            tokenExpiresAt,
            status: "connected",
            lastError: null,
            updatedAt: new Date(),
          },
        });

      await db
        .update(mailboxes)
        .set({
          email: targetMailboxEmail,
          isActive: true,
          updatedAt: new Date(),
        })
        .where(eq(mailboxes.id, mailboxId));

      const clientState = process.env.MICROSOFT_WEBHOOK_CLIENT_STATE || "";
      const notificationUrl = `${publicOrigin}/api/webhooks/microsoft/graph`;
      if (
        clientState &&
        !clientState.includes("your-") &&
        publicOrigin.startsWith("https://")
      ) {
        try {
          const sub = await createMailSubscription({
            mailboxId,
            organizationId: orgId,
            mailboxEmail: targetMailboxEmail,
            notificationUrl,
            clientState,
          });
          await db
            .insert(gmailWatchStates)
            .values({
              organizationId: orgId,
              mailboxId,
              topicName: sub.id,
              historyId: null,
              expirationAt: new Date(sub.expirationDateTime),
              status: "active",
              lastRenewedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: gmailWatchStates.mailboxId,
              set: {
                topicName: sub.id,
                expirationAt: new Date(sub.expirationDateTime),
                status: "active",
                lastRenewedAt: new Date(),
                updatedAt: new Date(),
              },
            });
        } catch (watchErr) {
          console.warn(
            `[microsoft-callback] Graph subscription warning for ${mailboxId}:`,
            watchErr
          );
        }
      }

      try {
        await enqueueTenantJob(QUEUE_NAMES.OUTLOOK_SYNC, {
          organizationId: orgId,
          mailboxId,
          mode: "initial",
          source: "microsoft_oauth_callback",
        });
      } catch {
        startBackgroundOutlookSync({
          organizationId: orgId,
          mailboxId,
          mode: "initial",
          source: "microsoft_oauth_callback",
        });
      }

      await emitDomainEvent(db, {
        organizationId: orgId,
        eventType: "mailbox.connected",
        mailboxId,
        payload: {
          mailboxId,
          email: accountEmail,
          provider: "outlook_oauth",
        },
      });

      await recordAuditLog({
        organizationId: orgId,
        actorUserId: null,
        action: "mailbox.connected",
        entityType: "mailbox",
        entityId: mailboxId,
        metadata: { email: accountEmail, provider: "outlook_oauth" },
      });
    }

    return NextResponse.redirect(
      new URL("/settings?tab=mailboxes&connected=success", publicOrigin)
    );
  } catch (err) {
    console.error("[microsoft-callback] OAuth callback failed:", err);
    return NextResponse.redirect(
      new URL(
        "/settings?tab=mailboxes&error=microsoft_oauth_exception",
        publicOrigin
      )
    );
  }
}

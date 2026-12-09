import { NextRequest, NextResponse } from "next/server";
import { createHmac } from "crypto";
import { eq } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import { gmailWatchStates, mailboxConnections, mailboxes, mailboxSyncStates, organizations } from "@/db/schema";
import { encryptOAuthTokens } from "@/lib/crypto/tokens";
import { recordAuditLog } from "@/lib/audit";
import { emitDomainEvent } from "@/lib/events/outbox";
import {
  createMailSubscription,
  exchangeMicrosoftAuthCode,
  fetchMicrosoftProfile,
  getLatestOutlookDeltaLinks,
  serializeOutlookDeltaCursor,
} from "@/lib/outlook/client";
import {
  consumeMailboxConnectToken,
  doesAuthorizedEmailMatchMailbox,
} from "@/lib/mailbox/connect-token";
import { enqueueTenantJob } from "@/workers/boss";
import { startBackgroundOutlookSync } from "@/workers/outlook-sync";
import { QUEUE_NAMES } from "@/workers/queues";
import { resolvePublicOrigin } from "@/lib/public-origin";

const SECRET =
  process.env.ENCRYPTION_MASTER_KEY ||
  process.env.AUTH_SECRET ||
  "dev-secret-key-storage-32-chars-min";

function tryPeekConnectToken(stateParam: string | null): string {
  if (!stateParam) return "";
  try {
    const wrapper = JSON.parse(
      Buffer.from(stateParam, "base64url").toString("utf8")
    );
    const data = JSON.parse(wrapper?.data || "{}");
    return typeof data?.connectToken === "string" ? data.connectToken : "";
  } catch {
    return "";
  }
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const code = searchParams.get("code");
  const error = searchParams.get("error");
  const stateParam = searchParams.get("state");
  const publicOrigin = resolvePublicOrigin(request);
  const peekedConnectToken = tryPeekConnectToken(stateParam);

  if (error || !code || !stateParam) {
    if (peekedConnectToken) {
      return NextResponse.redirect(
        new URL(
          `/connect/mailbox/${encodeURIComponent(peekedConnectToken)}?error=${encodeURIComponent(
            error || "oauth_cancelled"
          )}`,
          publicOrigin
        )
      );
    }
    return NextResponse.redirect(
      new URL(
        `/settings?tab=mailboxes&error=${encodeURIComponent(
          error || "oauth_cancelled"
        )}`,
        publicOrigin
      )
    );
  }

  let parsedConnectToken = peekedConnectToken;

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
          parsedConnectToken
            ? "/connect/mailbox/result?status=error&message=Invalid+or+expired+OAuth+state"
            : "/settings?tab=mailboxes&error=invalid_oauth_state",
          publicOrigin
        )
      );
    }

    const stateObj = JSON.parse(parsedStateWrapper.data);
    const {
      orgId,
      mailboxId,
      redirectUri: stateRedirectUri,
      connectToken,
    } = stateObj;
    parsedConnectToken =
      typeof connectToken === "string" ? connectToken : parsedConnectToken;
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

    let targetMailboxName = "";
    let connectedDisplayEmail = accountEmail;
    if (mailboxId) {
      const [existingMailbox] = await db
        .select({
          name: mailboxes.name,
          email: mailboxes.email,
          aliases: mailboxes.aliases,
        })
        .from(mailboxes)
        .where(eq(mailboxes.id, mailboxId))
        .limit(1);

      if (!existingMailbox) {
        return NextResponse.redirect(
          new URL(
            parsedConnectToken
              ? "/connect/mailbox/result?status=error&message=Target+mailbox+no+longer+exists"
              : "/settings?tab=mailboxes&error=mailbox_not_found",
            publicOrigin
          )
        );
      }

      targetMailboxName = existingMailbox.name;
      if (
        parsedConnectToken &&
        !doesAuthorizedEmailMatchMailbox({
          authorizedEmail: accountEmail,
          mailboxEmail: existingMailbox.email,
          aliases: existingMailbox.aliases,
        })
      ) {
        return NextResponse.redirect(
          new URL(
            `/connect/mailbox/${encodeURIComponent(
              parsedConnectToken
            )}?error=email_mismatch&actual=${encodeURIComponent(
              accountEmail
            )}&expected=${encodeURIComponent(existingMailbox.email)}`,
            publicOrigin
          )
        );
      }

      // Preserve configured shared mailbox email (e.g. support@company.com) if already set;
      // otherwise default to the signed-in Microsoft user's primary mail.
      const targetMailboxEmail = (
        existingMailbox?.email?.trim() || accountEmail
      ).toLowerCase();
      connectedDisplayEmail = targetMailboxEmail;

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

      const [existingSyncState] = await db
        .select({
          id: mailboxSyncStates.id,
          initialSyncCompleted: mailboxSyncStates.initialSyncCompleted,
        })
        .from(mailboxSyncStates)
        .where(eq(mailboxSyncStates.mailboxId, mailboxId))
        .limit(1);

      if (!existingSyncState?.initialSyncCompleted) {
        // New connection: anchor delta cursor at NOW ($deltatoken=latest) so older emails are skipped
        const cursor = await getLatestOutlookDeltaLinks({
          mailboxId,
          organizationId: orgId,
          mailboxEmail: targetMailboxEmail,
        }).catch((err) => {
          console.warn(
            `[microsoft-callback] Failed to fetch latest deltaLink for ${mailboxId}:`,
            err
          );
          return null;
        });

        if (cursor?.inboxDeltaLink) {
          const now = new Date();
          const serializedCursor = serializeOutlookDeltaCursor(cursor);
          await db
            .insert(mailboxSyncStates)
            .values({
              organizationId: orgId,
              mailboxId,
              lastHistoryId: serializedCursor,
              initialSyncCompleted: true,
              syncStatus: "idle",
              lastSuccessfulSyncAt: now,
              lastSyncError: null,
              consecutiveFailures: 0,
              syncProgress: null,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: mailboxSyncStates.mailboxId,
              set: {
                lastHistoryId: serializedCursor,
                initialSyncCompleted: true,
                syncStatus: "idle",
                lastSuccessfulSyncAt: now,
                lastSyncError: null,
                consecutiveFailures: 0,
                syncProgress: null,
                updatedAt: now,
              },
            });
        }
      } else {
        // Reauthorize: preserve existing cursor and run incremental catch-up
        try {
          await enqueueTenantJob(QUEUE_NAMES.OUTLOOK_SYNC, {
            organizationId: orgId,
            mailboxId,
            mode: "incremental",
            source: "microsoft_oauth_reauth_callback",
          });
        } catch {
          startBackgroundOutlookSync({
            organizationId: orgId,
            mailboxId,
            mode: "incremental",
            source: "microsoft_oauth_reauth_callback",
          });
        }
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

    if (parsedConnectToken) {
      await consumeMailboxConnectToken(parsedConnectToken);
      const [orgRow] = await publicDb
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      const resultUrl = new URL("/connect/mailbox/result", publicOrigin);
      resultUrl.searchParams.set("status", "success");
      resultUrl.searchParams.set("email", connectedDisplayEmail);
      if (targetMailboxName) resultUrl.searchParams.set("mailbox", targetMailboxName);
      if (orgRow?.name) resultUrl.searchParams.set("org", orgRow.name);
      return NextResponse.redirect(resultUrl);
    }

    return NextResponse.redirect(
      new URL("/settings?tab=mailboxes&connected=success", publicOrigin)
    );
  } catch (err) {
    console.error("[microsoft-callback] OAuth callback failed:", err);
    if (parsedConnectToken) {
      const errUrl = new URL("/connect/mailbox/result", publicOrigin);
      errUrl.searchParams.set("status", "error");
      errUrl.searchParams.set(
        "message",
        "An unexpected error occurred while connecting Microsoft 365 / Outlook. Please try generating a new link."
      );
      return NextResponse.redirect(errUrl);
    }
    return NextResponse.redirect(
      new URL(
        "/settings?tab=mailboxes&error=microsoft_oauth_exception",
        publicOrigin
      )
    );
  }
}

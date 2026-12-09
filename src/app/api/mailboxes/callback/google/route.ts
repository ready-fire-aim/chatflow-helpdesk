import { NextRequest, NextResponse } from "next/server";
import { createHmac } from "crypto";
import { eq } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import { gmailWatchStates, mailboxConnections, mailboxes, mailboxSyncStates, organizations } from "@/db/schema";
import { encryptOAuthTokens } from "@/lib/crypto/tokens";
import { recordAuditLog } from "@/lib/audit";
import { emitDomainEvent } from "@/lib/events/outbox";
import { getMailboxProfile, watchMailbox } from "@/lib/gmail/client";
import {
  consumeMailboxConnectToken,
  doesAuthorizedEmailMatchMailbox,
} from "@/lib/mailbox/connect-token";
import { enqueueTenantJob } from "@/workers/boss";
import { startBackgroundGmailSync } from "@/workers/gmail-sync";
import { QUEUE_NAMES } from "@/workers/queues";
import { resolvePublicOrigin } from "@/lib/public-origin";
import { getEnvVar } from "@/cloudflare/env";

function getOAuthStateSecret(): string {
  return (
    getEnvVar("ENCRYPTION_MASTER_KEY") ||
    getEnvVar("AUTH_SECRET") ||
    "dev-secret-key-storage-32-chars-min"
  );
}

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
    // 1. Verify HMAC state parameter
    const parsedStateWrapper = JSON.parse(
      Buffer.from(stateParam, "base64url").toString("utf8")
    );
    const expectedSig = createHmac("sha256", getOAuthStateSecret())
      .update(parsedStateWrapper.data)
      .digest("hex");

    if (parsedStateWrapper.sig !== expectedSig) {
      return NextResponse.redirect(
        new URL(
          parsedConnectToken
            ? `/connect/mailbox/result?status=error&message=Invalid+or+expired+OAuth+state`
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

    // 2. Exchange authorization code with Google OAuth 2.0
    const clientId =
      getEnvVar("GOOGLE_MAILBOX_CLIENT_ID") ||
      getEnvVar("GOOGLE_CLIENT_ID") ||
      "";
    const clientSecret =
      getEnvVar("GOOGLE_MAILBOX_CLIENT_SECRET") ||
      getEnvVar("GOOGLE_CLIENT_SECRET") ||
      "";
    const configuredRedirectUri = getEnvVar("GOOGLE_MAILBOX_REDIRECT_URI");
    const redirectUri =
      stateRedirectUri ||
      (configuredRedirectUri && !configuredRedirectUri.includes("your-subdomain")
        ? configuredRedirectUri
        : `${publicOrigin}/api/mailboxes/callback/google`);

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      console.error("[google-callback] Token exchange failed:", errText);
      return NextResponse.redirect(
        new URL(
          parsedConnectToken
            ? `/connect/mailbox/result?status=error&message=${encodeURIComponent(
                "Google authorization could not be completed. Please try generating a fresh authorization link."
              )}`
            : "/settings?tab=mailboxes&error=google_token_exchange_failed",
          publicOrigin
        )
      );
    }

    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;
    const refreshToken = tokenData.refresh_token;
    const expiresIn = Number(tokenData.expires_in || 3600);

    // 3. Fetch Google account email
    const userInfoRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const userInfo = userInfoRes.ok ? await userInfoRes.json() : {};
    const googleEmail = String(userInfo.email || "unknown@gmail.com")
      .trim()
      .toLowerCase();

    let targetMailboxName = "";
    if (mailboxId) {
      const [mbRow] = await db
        .select({
          id: mailboxes.id,
          name: mailboxes.name,
          email: mailboxes.email,
          aliases: mailboxes.aliases,
        })
        .from(mailboxes)
        .where(eq(mailboxes.id, mailboxId))
        .limit(1);

      if (!mbRow) {
        return NextResponse.redirect(
          new URL(
            parsedConnectToken
              ? "/connect/mailbox/result?status=error&message=Target+mailbox+no+longer+exists"
              : "/settings?tab=mailboxes&error=mailbox_not_found",
            publicOrigin
          )
        );
      }

      targetMailboxName = mbRow.name;
      if (
        parsedConnectToken &&
        !doesAuthorizedEmailMatchMailbox({
          authorizedEmail: googleEmail,
          mailboxEmail: mbRow.email,
          aliases: mbRow.aliases,
        })
      ) {
        return NextResponse.redirect(
          new URL(
            `/connect/mailbox/${encodeURIComponent(
              parsedConnectToken
            )}?error=email_mismatch&actual=${encodeURIComponent(
              googleEmail
            )}&expected=${encodeURIComponent(mbRow.email)}`,
            publicOrigin
          )
        );
      }
    }

    // 4. Encrypt tokens using AES-256-GCM
    const encrypted = encryptOAuthTokens({
      accessToken,
      refreshToken,
    });

    const tokenExpiresAt = new Date(Date.now() + expiresIn * 1000);
    const grantedScopes =
      typeof tokenData.scope === "string" && tokenData.scope.trim().length > 0
        ? tokenData.scope.trim().split(/\s+/)
        : [
            "openid",
            "https://www.googleapis.com/auth/userinfo.email",
            "https://www.googleapis.com/auth/gmail.modify",
          ];

    // 5. Upsert connection in PostgreSQL
    if (mailboxId) {
      await db
        .insert(mailboxConnections)
        .values({
          organizationId: orgId,
          mailboxId,
          provider: "gmail_oauth",
          googleEmail,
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
            provider: "gmail_oauth",
            googleEmail,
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
        .set({ isActive: true, updatedAt: new Date() })
        .where(eq(mailboxes.id, mailboxId));

      // 6. Register Google Cloud Pub/Sub watch (if configured) and capture current historyId
      const topicName =
        process.env.GOOGLE_PUBSUB_TOPIC ||
        (process.env.GOOGLE_CLOUD_PROJECT_ID && process.env.GOOGLE_PUBSUB_TOPIC_NAME
          ? `projects/${process.env.GOOGLE_CLOUD_PROJECT_ID}/topics/${process.env.GOOGLE_PUBSUB_TOPIC_NAME}`
          : process.env.GOOGLE_PUBSUB_TOPIC_NAME || "");

      let watchHistoryId: string | null = null;
      if (topicName && !topicName.includes("your-gcp-project-id")) {
        try {
          const watchRes = await watchMailbox(mailboxId, topicName, orgId);
          watchHistoryId = watchRes.historyId || null;
          const expirationDate = new Date(Number(watchRes.expiration));
          await db
            .insert(gmailWatchStates)
            .values({
              organizationId: orgId,
              mailboxId,
              topicName,
              historyId: watchRes.historyId,
              expirationAt: expirationDate,
              status: "active",
              lastRenewedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: gmailWatchStates.mailboxId,
              set: {
                topicName,
                historyId: watchRes.historyId,
                expirationAt: expirationDate,
                status: "active",
                lastRenewedAt: new Date(),
                updatedAt: new Date(),
              },
            });
        } catch (watchErr) {
          console.warn(
            `[google-callback] Pub/Sub watch registration warning for mailbox ${mailboxId}:`,
            watchErr
          );
        }
      }

      // Check if this mailbox already completed initial setup (Reauthorize vs New Connection)
      const [existingSyncState] = await db
        .select({
          id: mailboxSyncStates.id,
          initialSyncCompleted: mailboxSyncStates.initialSyncCompleted,
        })
        .from(mailboxSyncStates)
        .where(eq(mailboxSyncStates.mailboxId, mailboxId))
        .limit(1);

      if (!existingSyncState?.initialSyncCompleted) {
        // New connection: anchor cursor at NOW so older emails are skipped
        const profileRes = watchHistoryId
          ? null
          : await getMailboxProfile(mailboxId, orgId).catch((err) => {
              console.warn(
                `[google-callback] Failed to fetch profile historyId for ${mailboxId}:`,
                err
              );
              return null;
            });
        const currentHistoryId =
          watchHistoryId || profileRes?.historyId || null;

        if (currentHistoryId) {
          const now = new Date();
          await db
            .insert(mailboxSyncStates)
            .values({
              organizationId: orgId,
              mailboxId,
              lastHistoryId: currentHistoryId,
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
                lastHistoryId: currentHistoryId,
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
        // Reauthorizing an existing mailbox: preserve its lastHistoryId and run incremental catch-up
        try {
          await enqueueTenantJob(
            QUEUE_NAMES.GMAIL_SYNC,
            {
              organizationId: orgId,
              mailboxId,
              mode: "incremental",
              source: "oauth_reauth_callback",
            },
            {
              singletonKey: `gmail-sync-${mailboxId}`,
              expireInSeconds: 600,
            }
          );
        } catch (syncQueueErr) {
          console.warn(
            "[google-callback] Failed to enqueue incremental sync job:",
            syncQueueErr
          );
        }

        startBackgroundGmailSync({
          organizationId: orgId,
          mailboxId,
          mode: "incremental",
          source: "oauth_reauth_callback_immediate",
        });
      }
    }

    await recordAuditLog({
      organizationId: orgId,
      action: "mailbox.oauth_connected",
      entityType: "mailbox",
      entityId: mailboxId || null,
      metadata: {
        googleEmail,
        scopes: tokenData.scope,
      },
    });

    await emitDomainEvent(db, {
      organizationId: orgId,
      eventType: "mailbox.connected",
      mailboxId: mailboxId,
      payload: {
        mailboxId,
        googleEmail,
      },
    });

    if (parsedConnectToken) {
      await consumeMailboxConnectToken(parsedConnectToken);
      const [orgRow] = await publicDb
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      const resultUrl = new URL("/connect/mailbox/result", publicOrigin);
      resultUrl.searchParams.set("status", "success");
      resultUrl.searchParams.set("email", googleEmail);
      if (targetMailboxName) resultUrl.searchParams.set("mailbox", targetMailboxName);
      if (orgRow?.name) resultUrl.searchParams.set("org", orgRow.name);
      return NextResponse.redirect(resultUrl);
    }

    return NextResponse.redirect(
      new URL("/settings?tab=mailboxes&connected=success", publicOrigin)
    );
  } catch (err) {
    console.error("[google-callback] OAuth callback exception:", err);
    if (parsedConnectToken) {
      const errUrl = new URL("/connect/mailbox/result", publicOrigin);
      errUrl.searchParams.set("status", "error");
      errUrl.searchParams.set(
        "message",
        "An unexpected error occurred while connecting Gmail. Please try generating a new link."
      );
      return NextResponse.redirect(errUrl);
    }
    return NextResponse.redirect(
      new URL(
        "/settings?tab=mailboxes&error=oauth_processing_exception",
        publicOrigin
      )
    );
  }
}


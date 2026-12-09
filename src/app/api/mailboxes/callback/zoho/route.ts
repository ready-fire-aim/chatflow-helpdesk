import { NextRequest, NextResponse } from "next/server";
import { createHmac } from "crypto";
import { eq } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import { mailboxConnections, mailboxes, mailboxSyncStates, organizations } from "@/db/schema";
import { encryptOAuthTokens } from "@/lib/crypto/tokens";
import { recordAuditLog } from "@/lib/audit";
import { emitDomainEvent } from "@/lib/events/outbox";
import {
  encodeZohoProviderAccountId,
  exchangeZohoAuthCode,
  findInboxFolder,
  findSentFolder,
  listZohoAccounts,
  listZohoFolders,
  serializeZohoDeltaCursor,
  ZOHO_MAIL_SCOPES,
} from "@/lib/zoho/client";
import {
  consumeMailboxConnectToken,
  doesAuthorizedEmailMatchMailbox,
} from "@/lib/mailbox/connect-token";
import { enqueueTenantJob } from "@/workers/boss";
import { startBackgroundZohoSync } from "@/workers/zoho-sync";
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
  const location = searchParams.get("location") || searchParams.get("accounts-server");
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
      accountsBase: stateAccountsBase,
      connectToken,
    } = stateObj;
    parsedConnectToken =
      typeof connectToken === "string" ? connectToken : parsedConnectToken;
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
          parsedConnectToken
            ? "/connect/mailbox/result?status=error&message=No+Zoho+Mail+account+found"
            : "/settings?tab=mailboxes&error=zoho_no_account",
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

    let targetMailboxName = "";
    if (mailboxId) {
      const [mbRow] = await db
        .select({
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
          authorizedEmail: accountEmail,
          mailboxEmail: mbRow.email,
          aliases: mbRow.aliases,
        })
      ) {
        return NextResponse.redirect(
          new URL(
            `/connect/mailbox/${encodeURIComponent(
              parsedConnectToken
            )}?error=email_mismatch&actual=${encodeURIComponent(
              accountEmail
            )}&expected=${encodeURIComponent(mbRow.email)}`,
            publicOrigin
          )
        );
      }
    }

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

      const [existingSyncState] = await db
        .select({
          id: mailboxSyncStates.id,
          initialSyncCompleted: mailboxSyncStates.initialSyncCompleted,
        })
        .from(mailboxSyncStates)
        .where(eq(mailboxSyncStates.mailboxId, mailboxId))
        .limit(1);

      if (!existingSyncState?.initialSyncCompleted) {
        // New connection: anchor Zoho cursor timestamps at NOW so older emails are skipped
        const folders = await listZohoFolders({
          mailboxId,
          organizationId: orgId,
          accountId: String(primary.accountId),
        }).catch((err) => {
          console.warn(
            `[zoho-callback] Failed to list Zoho folders for ${mailboxId}:`,
            err
          );
          return null;
        });

        const nowMs = Date.now();
        const now = new Date(nowMs);
        const inboxFolder = folders ? findInboxFolder(folders) : undefined;
        const sentFolder = folders ? findSentFolder(folders) : undefined;
        const serializedCursor = serializeZohoDeltaCursor({
          dc: tokenData.dc,
          accountId: String(primary.accountId),
          inboxFolderId: inboxFolder?.folderId || null,
          sentFolderId: sentFolder?.folderId || null,
          lastInboxReceivedTime: nowMs,
          lastSentReceivedTime: nowMs,
        });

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
      } else {
        // Reauthorize: keep existing cursor timestamps and run incremental catch-up
        try {
          await enqueueTenantJob(QUEUE_NAMES.ZOHO_SYNC, {
            organizationId: orgId,
            mailboxId,
            mode: "incremental",
            source: "zoho_oauth_reauth_callback",
          });
        } catch {
          startBackgroundZohoSync({
            organizationId: orgId,
            mailboxId,
            mode: "incremental",
            source: "zoho_oauth_reauth_callback",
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

    if (parsedConnectToken) {
      await consumeMailboxConnectToken(parsedConnectToken);
      const [orgRow] = await publicDb
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      const resultUrl = new URL("/connect/mailbox/result", publicOrigin);
      resultUrl.searchParams.set("status", "success");
      resultUrl.searchParams.set("email", accountEmail);
      if (targetMailboxName) resultUrl.searchParams.set("mailbox", targetMailboxName);
      if (orgRow?.name) resultUrl.searchParams.set("org", orgRow.name);
      return NextResponse.redirect(resultUrl);
    }

    return NextResponse.redirect(
      new URL("/settings?tab=mailboxes&connected=success", publicOrigin)
    );
  } catch (err) {
    console.error("[zoho-callback] OAuth callback failed:", err);
    if (parsedConnectToken) {
      const errUrl = new URL("/connect/mailbox/result", publicOrigin);
      errUrl.searchParams.set("status", "error");
      errUrl.searchParams.set(
        "message",
        "An unexpected error occurred while connecting Zoho Mail. Please try generating a new link."
      );
      return NextResponse.redirect(errUrl);
    }
    return NextResponse.redirect(
      new URL(
        "/settings?tab=mailboxes&error=zoho_oauth_exception",
        publicOrigin
      )
    );
  }
}

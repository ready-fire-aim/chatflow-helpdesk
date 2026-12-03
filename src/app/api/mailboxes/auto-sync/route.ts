import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { mailboxConnections, mailboxes, mailboxSyncStates } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { isGmailProvider } from "@/lib/mailbox/types";
import {
  isMailboxSyncRunningInProcess,
  processGmailSyncJob,
} from "@/workers/gmail-sync";
import {
  isOutlookSyncRunningInProcess,
  processOutlookSyncJob,
} from "@/workers/outlook-sync";
import {
  isZohoSyncRunningInProcess,
  processZohoSyncJob,
} from "@/workers/zoho-sync";

const THROTTLE_MS = 45 * 1000; // 45 seconds cooldown per mailbox
const STALE_SYNC_MS = 10 * 60 * 1000; // 10 min safety timeout for stale DB lock

export async function POST() {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({ syncedCount: 0 });
    }

    const orgId = session.organizationId;
    const db = getTenantDb(orgId);

    const activeMailboxes = await db
      .select({
        id: mailboxes.id,
        email: mailboxes.email,
        provider: mailboxConnections.provider,
      })
      .from(mailboxes)
      .innerJoin(
        mailboxConnections,
        eq(mailboxes.id, mailboxConnections.mailboxId)
      )
      .where(
        and(
          eq(mailboxes.organizationId, orgId),
          eq(mailboxes.isActive, true),
          eq(mailboxConnections.status, "connected")
        )
      );

    if (activeMailboxes.length === 0) {
      return NextResponse.json({ syncedCount: 0 });
    }

    let totalSynced = 0;
    const now = Date.now();

    for (const mb of activeMailboxes) {
      try {
        const [syncState] = await db
          .select({
            lastSyncAttemptAt: mailboxSyncStates.lastSyncAttemptAt,
            syncStatus: mailboxSyncStates.syncStatus,
          })
          .from(mailboxSyncStates)
          .where(eq(mailboxSyncStates.mailboxId, mb.id))
          .limit(1);

        const provider = mb.provider || "gmail_oauth";
        const runningInProcess =
          (isGmailProvider(provider) &&
            isMailboxSyncRunningInProcess(mb.id)) ||
          (provider === "outlook_oauth" &&
            isOutlookSyncRunningInProcess(mb.id)) ||
          (provider === "zoho_oauth" && isZohoSyncRunningInProcess(mb.id));

        if (runningInProcess) {
          continue;
        }
        if (
          syncState?.syncStatus === "syncing" &&
          syncState.lastSyncAttemptAt &&
          now - syncState.lastSyncAttemptAt.getTime() < STALE_SYNC_MS
        ) {
          continue;
        }
        if (
          syncState?.lastSyncAttemptAt &&
          now - syncState.lastSyncAttemptAt.getTime() < THROTTLE_MS
        ) {
          continue;
        }

        if (provider === "outlook_oauth") {
          if (isOutlookSyncRunningInProcess(mb.id)) continue;
          const result = await processOutlookSyncJob({
            organizationId: orgId,
            mailboxId: mb.id,
            mode: "incremental",
            source: "inbox_auto_poll",
          });
          totalSynced += result.syncedMessagesCount + result.updatedEventsCount;
          continue;
        }

        if (provider === "zoho_oauth") {
          if (isZohoSyncRunningInProcess(mb.id)) continue;
          const result = await processZohoSyncJob({
            organizationId: orgId,
            mailboxId: mb.id,
            mode: "incremental",
            source: "inbox_auto_poll",
          });
          totalSynced += result.syncedMessagesCount + result.updatedEventsCount;
          continue;
        }

        if (!isGmailProvider(provider)) {
          continue;
        }

        const result = await processGmailSyncJob({
          organizationId: orgId,
          mailboxId: mb.id,
          mode: "incremental",
          source: "inbox_auto_poll",
        });

        totalSynced += result.syncedMessagesCount + result.updatedEventsCount;
      } catch (err) {
        console.error(`[auto-sync] Failed for mailbox ${mb.email}:`, err);
      }
    }

    return NextResponse.json({
      ok: true,
      syncedCount: totalSynced,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Auto-sync check failed",
      },
      { status: 500 }
    );
  }
}

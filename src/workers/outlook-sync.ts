import { and, eq, sql } from "drizzle-orm";
import { getTenantDb, type DbClient } from "@/db";
import {
  mailboxConnections,
  mailboxes,
  mailboxSyncStates,
  syncLogs,
  type MailboxSyncProgress,
} from "@/db/schema";
import { isMailboxClearHistoryRunning } from "@/lib/mailbox/clear-history-runner";
import { ingestParsedEmail } from "@/lib/gmail/ingestion";
import {
  getMessageAttachments,
  listFolderDelta,
  parseOutlookDeltaCursor,
  serializeOutlookDeltaCursor,
  type GraphAttachment,
} from "@/lib/outlook/client";
import { parseGraphMessage } from "@/lib/outlook/parser";
import { getCfExecutionContext } from "@/cloudflare/env";
import { TenantJobData } from "./boss";

export interface OutlookSyncJobPayload extends TenantJobData {
  mailboxId: string;
  mode?: "initial" | "incremental" | "reconciliation" | "full";
  source?: string;
}

export interface OutlookSyncJobResult {
  syncedMessagesCount: number;
  updatedEventsCount: number;
}

const inFlightOutlookSyncs = new Map<string, Promise<OutlookSyncJobResult>>();

export function isOutlookSyncRunningInProcess(mailboxId: string): boolean {
  return inFlightOutlookSyncs.has(mailboxId);
}

export function startBackgroundOutlookSync(data: OutlookSyncJobPayload): {
  started: boolean;
} {
  if (inFlightOutlookSyncs.has(data.mailboxId)) {
    return { started: false };
  }
  const promise = processOutlookSyncJob(data).catch((err) => {
    console.error(
      `[outlook-sync] Background sync failed for ${data.mailboxId}:`,
      err
    );
  });
  const ctx = getCfExecutionContext();
  if (ctx?.waitUntil) {
    ctx.waitUntil(promise);
  }
  return { started: true };
}

export async function processOutlookSyncJob(
  data: OutlookSyncJobPayload
): Promise<OutlookSyncJobResult> {
  const existing = inFlightOutlookSyncs.get(data.mailboxId);
  if (existing) return existing;

  const run = executeOutlookSyncJob(data).finally(() => {
    inFlightOutlookSyncs.delete(data.mailboxId);
  });
  inFlightOutlookSyncs.set(data.mailboxId, run);
  return run;
}

async function broadcastOutlookProgress(
  db: DbClient,
  organizationId: string,
  mailboxId: string,
  progress: MailboxSyncProgress
) {
  try {
    await db
      .update(mailboxSyncStates)
      .set({ syncProgress: progress, updatedAt: new Date() })
      .where(eq(mailboxSyncStates.mailboxId, mailboxId));

    void db;
    void organizationId;
    void mailboxId;
    void progress;
  } catch {
    // Non-blocking
  }
}

async function executeOutlookSyncJob(
  data: OutlookSyncJobPayload
): Promise<OutlookSyncJobResult> {
  const startTime = Date.now();
  const { mailboxId, organizationId, mode } = data;
  const db = getTenantDb(organizationId);

  const [mailbox] = await db
    .select()
    .from(mailboxes)
    .where(eq(mailboxes.id, mailboxId))
    .limit(1);

  if (!mailbox || !mailbox.isActive) {
    return { syncedMessagesCount: 0, updatedEventsCount: 0 };
  }

  if (await isMailboxClearHistoryRunning(organizationId, mailboxId)) {
    console.info(
      `[outlook-sync] Skipping mailbox ${mailboxId} while clear-history job is running`
    );
    return { syncedMessagesCount: 0, updatedEventsCount: 0 };
  }

  const [connection] = await db
    .select()
    .from(mailboxConnections)
    .where(eq(mailboxConnections.mailboxId, mailboxId))
    .limit(1);

  if (!connection || connection.provider !== "outlook_oauth") {
    console.info(
      `[outlook-sync] Skipping mailbox ${mailboxId} — provider is ${connection?.provider || "missing"}`
    );
    return { syncedMessagesCount: 0, updatedEventsCount: 0 };
  }

  let [syncState] = await db
    .select()
    .from(mailboxSyncStates)
    .where(eq(mailboxSyncStates.mailboxId, mailboxId))
    .limit(1);

  if (!syncState) {
    const [created] = await db
      .insert(mailboxSyncStates)
      .values({
        organizationId,
        mailboxId,
        initialSyncCompleted: false,
        syncStatus: "syncing",
        lastSyncAttemptAt: new Date(),
      })
      .returning();
    syncState = created;
  } else {
    await db
      .update(mailboxSyncStates)
      .set({
        syncStatus: "syncing",
        lastSyncAttemptAt: new Date(),
        lastSyncError: null,
        updatedAt: new Date(),
      })
      .where(eq(mailboxSyncStates.mailboxId, mailboxId));
  }

  const forceFull =
    mode === "full" ||
    mode === "initial" ||
    !syncState.initialSyncCompleted ||
    !syncState.lastHistoryId;
  const cursor = forceFull
    ? {}
    : parseOutlookDeltaCursor(syncState.lastHistoryId);

  const progress: MailboxSyncProgress = {
    phase: "syncing",
    mode: forceFull ? "full" : "incremental",
    totalMessages: 0,
    syncedMessages: 0,
    remainingMessages: 0,
    percentage: 0,
    updatedAt: new Date().toISOString(),
  };

  await broadcastOutlookProgress(db, organizationId, mailboxId, progress);

  let syncedMessagesCount = 0;

  try {
    const mailboxEmail = mailbox.email || connection.googleEmail;

    const inbox = await listFolderDelta({
      mailboxId,
      organizationId,
      mailboxEmail,
      folder: "Inbox",
      deltaLink: cursor.inboxDeltaLink,
    });

    const sent = await listFolderDelta({
      mailboxId,
      organizationId,
      mailboxEmail,
      folder: "SentItems",
      deltaLink: cursor.sentDeltaLink,
    });

    const allMessages = [...inbox.messages, ...sent.messages];
    progress.totalMessages = allMessages.length;
    progress.remainingMessages = allMessages.length;
    progress.updatedAt = new Date().toISOString();
    await broadcastOutlookProgress(db, organizationId, mailboxId, progress);

    for (let i = 0; i < allMessages.length; i++) {
      const msg = allMessages[i];
      try {
        let attachments: GraphAttachment[] = [];
        if (msg.hasAttachments) {
          attachments = await getMessageAttachments({
            mailboxId,
            organizationId,
            mailboxEmail,
            messageId: msg.id,
          });
        }
        const parsed = parseGraphMessage(msg, attachments);
        await ingestParsedEmail(mailboxId, parsed, organizationId);
        syncedMessagesCount++;
      } catch (msgErr) {
        console.warn(
          `[outlook-sync] Failed to ingest message ${msg.id}:`,
          msgErr instanceof Error ? msgErr.message : msgErr
        );
      }

      progress.syncedMessages = syncedMessagesCount;
      progress.remainingMessages = Math.max(0, allMessages.length - (i + 1));
      progress.percentage =
        allMessages.length === 0
          ? 100
          : Math.round(((i + 1) / allMessages.length) * 100);
      progress.updatedAt = new Date().toISOString();

      if (i % 5 === 0 || i === allMessages.length - 1) {
        await broadcastOutlookProgress(db, organizationId, mailboxId, progress);
      }
    }

    const nextCursor = serializeOutlookDeltaCursor({
      inboxDeltaLink: inbox.deltaLink,
      sentDeltaLink: sent.deltaLink,
    });

    await db
      .update(mailboxSyncStates)
      .set({
        lastHistoryId: nextCursor,
        initialSyncCompleted: true,
        syncStatus: "idle",
        lastSuccessfulSyncAt: new Date(),
        consecutiveFailures: 0,
        lastSyncError: null,
        syncProgress: {
          ...progress,
          phase: "idle",
          percentage: 100,
          remainingMessages: 0,
          updatedAt: new Date().toISOString(),
        },
        updatedAt: new Date(),
      })
      .where(eq(mailboxSyncStates.mailboxId, mailboxId));

    await db.insert(syncLogs).values({
      organizationId,
      mailboxId,
      syncType: forceFull ? "full" : "incremental",
      status: "completed",
      endHistoryId: nextCursor.slice(0, 120),
      messagesProcessed: syncedMessagesCount,
      durationMs: Date.now() - startTime,
    });

    return { syncedMessagesCount, updatedEventsCount: 0 };
  } catch (syncErr) {
    const errorMsg =
      syncErr instanceof Error ? syncErr.message : String(syncErr);

    await db
      .update(mailboxSyncStates)
      .set({
        syncStatus: "error",
        lastSyncError: errorMsg,
        consecutiveFailures: (syncState.consecutiveFailures || 0) + 1,
        syncProgress: null,
        updatedAt: new Date(),
      })
      .where(eq(mailboxSyncStates.mailboxId, mailboxId));

    await db
      .update(mailboxConnections)
      .set({
        status: errorMsg.includes("Reauthorization")
          ? "reauth_required"
          : "sync_issue",
        lastError: errorMsg,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(mailboxConnections.mailboxId, mailboxId),
          eq(mailboxConnections.organizationId, organizationId)
        )
      );

    await db.insert(syncLogs).values({
      organizationId,
      mailboxId,
      syncType: forceFull ? "full" : "incremental",
      status: "failed",
      messagesProcessed: syncedMessagesCount,
      durationMs: Date.now() - startTime,
      errorMessage: errorMsg,
    });

    throw syncErr;
  }
}

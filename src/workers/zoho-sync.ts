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
import type { ParsedAttachmentInfo } from "@/lib/gmail/parser";
import {
  decodeZohoProviderAccountId,
  downloadZohoAttachment,
  findInboxFolder,
  findSentFolder,
  getZohoMessageAttachmentInfo,
  getZohoMessageContent,
  listZohoFolderMessages,
  listZohoFolders,
  parseZohoDeltaCursor,
  serializeZohoDeltaCursor,
  zohoTimeToMs,
  type ZohoMessageSummary,
} from "@/lib/zoho/client";
import { parseZohoMessage } from "@/lib/zoho/parser";
import { getCfExecutionContext } from "@/cloudflare/env";
import { TenantJobData } from "./boss";

export interface ZohoSyncJobPayload extends TenantJobData {
  mailboxId: string;
  mode?: "initial" | "incremental" | "reconciliation" | "full";
  source?: string;
}

export interface ZohoSyncJobResult {
  syncedMessagesCount: number;
  updatedEventsCount: number;
}

const inFlightZohoSyncs = new Map<string, Promise<ZohoSyncJobResult>>();

export function isZohoSyncRunningInProcess(mailboxId: string): boolean {
  return inFlightZohoSyncs.has(mailboxId);
}

export function startBackgroundZohoSync(data: ZohoSyncJobPayload): {
  started: boolean;
} {
  if (inFlightZohoSyncs.has(data.mailboxId)) {
    return { started: false };
  }
  const promise = processZohoSyncJob(data).catch((err) => {
    console.error(
      `[zoho-sync] Background sync failed for ${data.mailboxId}:`,
      err
    );
  });
  const ctx = getCfExecutionContext();
  if (ctx?.waitUntil) {
    ctx.waitUntil(promise);
  }
  return { started: true };
}

export async function processZohoSyncJob(
  data: ZohoSyncJobPayload
): Promise<ZohoSyncJobResult> {
  const existing = inFlightZohoSyncs.get(data.mailboxId);
  if (existing) return existing;

  const run = executeZohoSyncJob(data).finally(() => {
    inFlightZohoSyncs.delete(data.mailboxId);
  });
  inFlightZohoSyncs.set(data.mailboxId, run);
  return run;
}

async function broadcastZohoProgress(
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

async function loadFolderMessages(params: {
  mailboxId: string;
  organizationId: string;
  accountId: string;
  folderId: string;
  sinceMs: number | null;
  forceFull: boolean;
}): Promise<ZohoMessageSummary[]> {
  const collected: ZohoMessageSummary[] = [];
  let start = 1;
  const limit = 50;
  for (let page = 0; page < 40; page++) {
    const batch = await listZohoFolderMessages({
      mailboxId: params.mailboxId,
      organizationId: params.organizationId,
      accountId: params.accountId,
      folderId: params.folderId,
      start,
      limit,
    });
    if (!batch.length) break;

    for (const msg of batch) {
      const received = zohoTimeToMs(msg.receivedTime || msg.sentDateInGMT);
      if (!params.forceFull && params.sinceMs && received <= params.sinceMs) {
        continue;
      }
      collected.push(msg);
    }

    // Stop early on incremental when page is entirely older than cursor
    if (!params.forceFull && params.sinceMs) {
      const newestInPage = Math.max(
        ...batch.map((m) => zohoTimeToMs(m.receivedTime || m.sentDateInGMT))
      );
      const oldestInPage = Math.min(
        ...batch.map((m) => zohoTimeToMs(m.receivedTime || m.sentDateInGMT))
      );
      if (oldestInPage <= params.sinceMs && newestInPage <= params.sinceMs) {
        break;
      }
    }

    if (batch.length < limit) break;
    start += limit;
  }
  return collected;
}

async function executeZohoSyncJob(
  data: ZohoSyncJobPayload
): Promise<ZohoSyncJobResult> {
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
      `[zoho-sync] Skipping mailbox ${mailboxId} while clear-history job is running`
    );
    return { syncedMessagesCount: 0, updatedEventsCount: 0 };
  }

  const [connection] = await db
    .select()
    .from(mailboxConnections)
    .where(eq(mailboxConnections.mailboxId, mailboxId))
    .limit(1);

  if (!connection || connection.provider !== "zoho_oauth") {
    console.info(
      `[zoho-sync] Skipping mailbox ${mailboxId} — provider is ${connection?.provider || "missing"}`
    );
    return { syncedMessagesCount: 0, updatedEventsCount: 0 };
  }

  const decoded = decodeZohoProviderAccountId(connection.providerAccountId);
  if (!decoded?.accountId) {
    throw new Error(
      `[zoho-sync] Missing Zoho accountId on mailbox ${mailboxId}. Reauthorize.`
    );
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
    ? { dc: decoded.dc, accountId: decoded.accountId }
    : {
        ...parseZohoDeltaCursor(syncState.lastHistoryId),
        dc: decoded.dc,
        accountId: decoded.accountId,
      };

  const progress: MailboxSyncProgress = {
    phase: "syncing",
    mode: forceFull ? "full" : "incremental",
    totalMessages: 0,
    syncedMessages: 0,
    remainingMessages: 0,
    percentage: 0,
    updatedAt: new Date().toISOString(),
  };

  await broadcastZohoProgress(db, organizationId, mailboxId, progress);

  let syncedMessagesCount = 0;

  try {
    const folders = await listZohoFolders({
      mailboxId,
      organizationId,
      accountId: decoded.accountId,
    });
    const inbox = findInboxFolder(folders);
    const sent = findSentFolder(folders);

    const inboxFolderId = inbox?.folderId || cursor.inboxFolderId || null;
    const sentFolderId = sent?.folderId || cursor.sentFolderId || null;

    const inboxMsgs = inboxFolderId
      ? await loadFolderMessages({
          mailboxId,
          organizationId,
          accountId: decoded.accountId,
          folderId: inboxFolderId,
          sinceMs: cursor.lastInboxReceivedTime || null,
          forceFull,
        })
      : [];

    const sentMsgs = sentFolderId
      ? await loadFolderMessages({
          mailboxId,
          organizationId,
          accountId: decoded.accountId,
          folderId: sentFolderId,
          sinceMs: cursor.lastSentReceivedTime || null,
          forceFull,
        })
      : [];

    const all = [
      ...inboxMsgs.map((m) => ({ msg: m, folderId: inboxFolderId! })),
      ...sentMsgs.map((m) => ({ msg: m, folderId: sentFolderId! })),
    ];

    progress.totalMessages = all.length;
    progress.remainingMessages = all.length;
    progress.updatedAt = new Date().toISOString();
    await broadcastZohoProgress(db, organizationId, mailboxId, progress);

    let maxInbox = cursor.lastInboxReceivedTime || 0;
    let maxSent = cursor.lastSentReceivedTime || 0;

    for (let i = 0; i < all.length; i++) {
      const { msg, folderId } = all[i];
      try {
        const content = await getZohoMessageContent({
          mailboxId,
          organizationId,
          accountId: decoded.accountId,
          folderId,
          messageId: msg.messageId,
        });

        const attachments: ParsedAttachmentInfo[] = [];
        const hasAtt =
          msg.hasAttachment === true ||
          msg.hasAttachment === 1 ||
          msg.hasAttachment === "1" ||
          msg.hasAttachment === "true";

        if (hasAtt) {
          const infos = await getZohoMessageAttachmentInfo({
            mailboxId,
            organizationId,
            accountId: decoded.accountId,
            folderId,
            messageId: msg.messageId,
          });
          for (const info of infos) {
            if (!info.attachmentId) continue;
            try {
              const buf = await downloadZohoAttachment({
                mailboxId,
                organizationId,
                accountId: decoded.accountId,
                folderId,
                messageId: msg.messageId,
                attachmentId: info.attachmentId,
              });
              attachments.push({
                filename: info.attachmentName || "attachment",
                mimeType: info.contentType || "application/octet-stream",
                size: info.attachmentSize || buf.length,
                attachmentId: info.attachmentId,
                isInline: false,
                dataBuffer: buf,
              });
            } catch (attErr) {
              console.warn(
                `[zoho-sync] attachment download failed for ${msg.messageId}:`,
                attErr instanceof Error ? attErr.message : attErr
              );
            }
          }
        }

        const parsed = parseZohoMessage({
          summary: msg,
          content,
          attachments,
        });
        await ingestParsedEmail(mailboxId, parsed, organizationId);
        syncedMessagesCount++;

        const received = zohoTimeToMs(msg.receivedTime || msg.sentDateInGMT);
        if (folderId === inboxFolderId) {
          maxInbox = Math.max(maxInbox, received);
        }
        if (folderId === sentFolderId) {
          maxSent = Math.max(maxSent, received);
        }
      } catch (msgErr) {
        console.warn(
          `[zoho-sync] Failed to ingest message ${msg.messageId}:`,
          msgErr instanceof Error ? msgErr.message : msgErr
        );
      }

      progress.syncedMessages = syncedMessagesCount;
      progress.remainingMessages = Math.max(0, all.length - (i + 1));
      progress.percentage =
        all.length === 0 ? 100 : Math.round(((i + 1) / all.length) * 100);
      progress.updatedAt = new Date().toISOString();
      if (i % 5 === 0 || i === all.length - 1) {
        await broadcastZohoProgress(db, organizationId, mailboxId, progress);
      }
    }

    const nextCursor = serializeZohoDeltaCursor({
      dc: decoded.dc,
      accountId: decoded.accountId,
      inboxFolderId,
      sentFolderId,
      lastInboxReceivedTime: maxInbox || cursor.lastInboxReceivedTime || null,
      lastSentReceivedTime: maxSent || cursor.lastSentReceivedTime || null,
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

import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db as publicDb, getTenantDb, type DbClient } from "@/db";
import {
  conversations,
  mailboxes,
  mailboxConnections,
  mailboxSyncStates,
  gmailWatchStates,
  messages,
  organizations,
  syncLogs,
  type MailboxSyncProgress,
} from "@/db/schema";
import {
  getMessage,
  listHistory,
  listMessages,
  watchMailbox,
  GmailApiError,
  type GmailHistoryRecord,
} from "@/lib/gmail/client";
import { parseGmailMessage } from "@/lib/gmail/parser";
import { ingestParsedEmail } from "@/lib/gmail/ingestion";
import { isMailboxClearHistoryRunning } from "@/lib/mailbox/clear-history-runner";
import { isGmailProvider } from "@/lib/mailbox/types";
import { getCfExecutionContext } from "@/cloudflare/env";
import { TenantJobData } from "./boss";

export interface GmailSyncJobPayload extends TenantJobData {
  mailboxId: string;
  mode?: "initial" | "incremental" | "reconciliation" | "full";
  pubsubHistoryId?: string;
  source?: string;
}

export interface GmailSyncJobResult {
  syncedMessagesCount: number;
  updatedEventsCount: number;
  newHistoryId?: string;
}

const PACE_DELAY_MS = 100; // ~10 getMessage calls/sec (~3,000 quota units/min < 6,000 cap)
const PROGRESS_BATCH_SIZE = 20;
const RATE_LIMIT_COOLDOWN_MS = 35_000;
const MAX_FULL_SCAN_PAGES = 100; // Up to 50,000 message IDs at maxResults=500

const globalForSyncLocks = globalThis as unknown as {
  inFlightMailboxSyncs?: Map<string, Promise<GmailSyncJobResult>>;
};

const inFlightMailboxSyncs =
  globalForSyncLocks.inFlightMailboxSyncs ??
  (globalForSyncLocks.inFlightMailboxSyncs = new Map<
    string,
    Promise<GmailSyncJobResult>
  >());

export function isMailboxSyncRunningInProcess(mailboxId: string): boolean {
  return inFlightMailboxSyncs.has(mailboxId);
}

/**
 * Triggers a non-blocking background full/initial sync for large mailboxes (10,000+ emails)
 * without holding an HTTP request open.
 */
export function startBackgroundGmailSync(data: GmailSyncJobPayload): {
  started: boolean;
} {
  if (inFlightMailboxSyncs.has(data.mailboxId)) {
    return { started: false };
  }
  const promise = processGmailSyncJob(data).catch((err) => {
    console.error(
      `[gmail-sync] Background sync failed for mailbox ${data.mailboxId}:`,
      err
    );
  });
  const ctx = getCfExecutionContext();
  if (ctx?.waitUntil) {
    ctx.waitUntil(promise);
  }
  return { started: true };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isSyntheticGmailId(id?: string | null): boolean {
  if (!id) return true;
  return /^(sim_|sim-|local-|dev-|sample-)/i.test(id.trim());
}

function updateMaxHistoryId(
  current: string | undefined,
  incoming: string | undefined
): string | undefined {
  if (!incoming) return current;
  if (!current) return incoming;
  try {
    return BigInt(incoming) > BigInt(current) ? incoming : current;
  } catch {
    return incoming;
  }
}

async function publishTenantRealtimeEvent(
  db: DbClient,
  organizationId: string,
  eventType: string,
  data: Record<string, unknown>
) {
  void db;
  void organizationId;
  void eventType;
  void data;
}

async function updateAndBroadcastProgress(
  db: DbClient,
  syncStateId: string,
  organizationId: string,
  mailboxId: string,
  progress: MailboxSyncProgress
) {
  try {
    await db
      .update(mailboxSyncStates)
      .set({
        syncProgress: progress,
        updatedAt: new Date(),
      })
      .where(eq(mailboxSyncStates.id, syncStateId));

    await publishTenantRealtimeEvent(
      db,
      organizationId,
      "mailbox.sync_progress",
      {
        mailboxId,
        syncProgress: progress,
      }
    );
  } catch {
    // Progress persistence should never crash sync
  }
}

/**
 * Resolves conversation IDs in PostgreSQL for a Gmail message ID or thread ID.
 */
async function findConversationForGmailRef(
  db: DbClient,
  mailboxId: string,
  organizationId: string,
  gmailMessageId?: string,
  gmailThreadId?: string
) {
  if (gmailThreadId && !isSyntheticGmailId(gmailThreadId)) {
    const [byThread] = await db
      .select({
        id: conversations.id,
        status: conversations.status,
        state: conversations.state,
        isStarred: conversations.isStarred,
        isReadByAgent: conversations.isReadByAgent,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.mailboxId, mailboxId),
          eq(conversations.gmailThreadId, gmailThreadId)
        )
      )
      .limit(1);
    if (byThread) return byThread;
  }

  if (gmailMessageId && !isSyntheticGmailId(gmailMessageId)) {
    const [msgRow] = await db
      .select({ conversationId: messages.conversationId })
      .from(messages)
      .where(
        and(
          eq(messages.mailboxId, mailboxId),
          eq(messages.gmailMessageId, gmailMessageId)
        )
      )
      .limit(1);

    if (msgRow) {
      const [byMsg] = await db
        .select({
          id: conversations.id,
          status: conversations.status,
          state: conversations.state,
          isStarred: conversations.isStarred,
          isReadByAgent: conversations.isReadByAgent,
        })
        .from(conversations)
        .where(eq(conversations.id, msgRow.conversationId))
        .limit(1);
      if (byMsg) return byMsg;
    }
  }

  return null;
}

/**
 * Applies deletions and label additions/removals from Gmail History records to PostgreSQL.
 */
async function processHistorySideEffects(
  db: DbClient,
  mailboxId: string,
  organizationId: string,
  records: GmailHistoryRecord[]
): Promise<number> {
  let updatedEventsCount = 0;

  for (const rec of records) {
    // 1. Permanently deleted messages in Gmail -> move conversation to Deleted
    for (const delItem of rec.messagesDeleted || []) {
      const conv = await findConversationForGmailRef(
        db,
        mailboxId,
        organizationId,
        delItem.message?.id,
        delItem.message?.threadId
      );
      if (conv && conv.state !== "deleted") {
        await db
          .update(conversations)
          .set({ state: "deleted", updatedAt: new Date() })
          .where(eq(conversations.id, conv.id));
        updatedEventsCount++;
      }
    }

    // 2. Labels Added (TRASH, SPAM, STARRED, UNREAD)
    for (const lblAdded of rec.labelsAdded || []) {
      const labels = lblAdded.labelIds || [];
      if (labels.length === 0) continue;

      const conv = await findConversationForGmailRef(
        db,
        mailboxId,
        organizationId,
        lblAdded.message?.id,
        lblAdded.message?.threadId
      );
      if (!conv) continue;

      const patch: Partial<typeof conversations.$inferInsert> = {};
      if (labels.includes("TRASH") && conv.state !== "deleted") {
        patch.state = "deleted";
      }
      if (labels.includes("SPAM") && conv.status !== "spam") {
        patch.status = "spam";
      }
      if (labels.includes("STARRED") && !conv.isStarred) {
        patch.isStarred = true;
      }
      if (labels.includes("UNREAD") && conv.isReadByAgent) {
        patch.isReadByAgent = false;
      }

      if (Object.keys(patch).length > 0) {
        patch.updatedAt = new Date();
        await db
          .update(conversations)
          .set(patch)
          .where(eq(conversations.id, conv.id));
        updatedEventsCount++;
      }
    }

    // 3. Labels Removed (TRASH restored, SPAM unmarked, STARRED removed, UNREAD read)
    for (const lblRemoved of rec.labelsRemoved || []) {
      const labels = lblRemoved.labelIds || [];
      if (labels.length === 0) continue;

      const conv = await findConversationForGmailRef(
        db,
        mailboxId,
        organizationId,
        lblRemoved.message?.id,
        lblRemoved.message?.threadId
      );
      if (!conv) continue;

      const patch: Partial<typeof conversations.$inferInsert> = {};
      if (labels.includes("TRASH") && conv.state === "deleted") {
        patch.state = "published";
      }
      if (labels.includes("SPAM") && conv.status === "spam") {
        patch.status = "open";
      }
      if (labels.includes("STARRED") && conv.isStarred) {
        patch.isStarred = false;
      }
      if (labels.includes("UNREAD") && !conv.isReadByAgent) {
        patch.isReadByAgent = true;
      }

      if (Object.keys(patch).length > 0) {
        patch.updatedAt = new Date();
        await db
          .update(conversations)
          .set(patch)
          .where(eq(conversations.id, conv.id));
        updatedEventsCount++;
      }
    }
  }

  return updatedEventsCount;
}

/**
 * Executes a full, initial, or incremental two-way synchronization for a mailbox.
 * Enforces an in-process per-mailbox lock so duplicate sync jobs never overlap.
 */
export async function processGmailSyncJob(
  data: GmailSyncJobPayload
): Promise<GmailSyncJobResult> {
  const existingPromise = inFlightMailboxSyncs.get(data.mailboxId);
  if (existingPromise) {
    return existingPromise;
  }

  const runPromise = executeGmailSyncJob(data).finally(() => {
    inFlightMailboxSyncs.delete(data.mailboxId);
  });

  inFlightMailboxSyncs.set(data.mailboxId, runPromise);
  return runPromise;
}

async function executeGmailSyncJob(
  data: GmailSyncJobPayload
): Promise<GmailSyncJobResult> {
  const startTime = Date.now();
  const { mailboxId, organizationId, mode, pubsubHistoryId } = data;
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
      `[gmail-sync] Skipping mailbox ${mailboxId} while clear-history job is running`
    );
    return { syncedMessagesCount: 0, updatedEventsCount: 0 };
  }

  const [connection] = await db
    .select({
      provider: mailboxConnections.provider,
      status: mailboxConnections.status,
    })
    .from(mailboxConnections)
    .where(eq(mailboxConnections.mailboxId, mailboxId))
    .limit(1);

  // Outlook / Zoho / IMAP have their own sync workers — never run Gmail API here.
  if (!isGmailProvider(connection?.provider)) {
    console.info(
      `[mailbox-sync] Skipping Gmail sync for mailbox ${mailboxId} (provider=${connection?.provider || "unknown"}).`
    );
    return { syncedMessagesCount: 0, updatedEventsCount: 0 };
  }

  // 1. Get or create mailbox sync state record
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
        updatedAt: new Date(),
      })
      .where(eq(mailboxSyncStates.id, syncState.id));
  }

  let syncedMessagesCount = 0;
  let updatedEventsCount = 0;
  const startingHistoryId = syncState.lastHistoryId || pubsubHistoryId || null;
  let latestHistoryId = syncState.lastHistoryId || pubsubHistoryId;
  const isInitialOrFull =
    mode === "initial" ||
    mode === "full" ||
    !syncState.initialSyncCompleted ||
    !syncState.lastHistoryId;
  const effectiveSyncType =
    mode === "full"
      ? "full"
      : isInitialOrFull
      ? "initial"
      : mode === "reconciliation"
      ? "reconciliation"
      : "incremental";

  try {
    if (isInitialOrFull) {
      console.log(
        `[gmail-sync] Running ${effectiveSyncType} sync (all history + spam + deletion reconciliation) for ${mailbox.email}`
      );

      // Phase A: Fast ID Discovery using maxResults=500 (5 quota units per 500 IDs)
      await updateAndBroadcastProgress(
        db,
        syncState.id,
        organizationId,
        mailboxId,
        {
          phase: "discovering",
          mode: effectiveSyncType,
          totalMessages: 0,
          syncedMessages: 0,
          remainingMessages: 0,
          percentage: 0,
          updatedAt: new Date().toISOString(),
        }
      );

      const allDiscoveredItems: Array<{ id: string; threadId: string }> = [];
      let pageToken: string | undefined;
      let pagesScanned = 0;
      let fullScanCompleted = false;

      do {
        const listRes = await listMessages(
          mailboxId,
          undefined,
          500,
          pageToken,
          organizationId,
          true // includeSpamTrash = true
        );
        const msgItems = listRes.messages || [];
        allDiscoveredItems.push(...msgItems);
        pageToken = listRes.nextPageToken;
        pagesScanned++;
      } while (pageToken && pagesScanned < MAX_FULL_SCAN_PAGES);

      fullScanCompleted = !pageToken;

      // Also fetch TRASH IDs cleanly (to move trashed Gmail threads into Deleted)
      const trashedIdSet = new Set<string>();
      let trashScanCompleted = false;
      try {
        let trashToken: string | undefined;
        let trashPages = 0;
        do {
          const trashRes = await listMessages(
            mailboxId,
            "in:trash",
            500,
            trashToken,
            organizationId,
            true
          );
          for (const tm of trashRes.messages || []) {
            trashedIdSet.add(tm.id);
          }
          trashToken = trashRes.nextPageToken;
          trashPages++;
        } while (trashToken && trashPages < 20);
        trashScanCompleted = !trashToken;
      } catch (trashErr) {
        console.warn(
          `[gmail-sync] Trash ID scan warning for ${mailbox.email}:`,
          trashErr
        );
      }

      // Deduplicate & check which Gmail IDs already exist in PostgreSQL in batches of 1,000
      const liveGmailSet = new Set<string>();
      const uniqueDiscoveredItems: Array<{ id: string; threadId: string }> = [];
      for (const item of allDiscoveredItems) {
        if (!liveGmailSet.has(item.id)) {
          liveGmailSet.add(item.id);
          uniqueDiscoveredItems.push(item);
        }
      }

      const existingSet = new Set<string>();
      const allIds = uniqueDiscoveredItems.map((m) => m.id);
      // Cloudflare D1 limits bound SQL parameters to 100 per query; batch by 80
      for (let i = 0; i < allIds.length; i += 80) {
        const chunkIds = allIds.slice(i, i + 80);
        const existingRows = await db
          .select({ gmailMessageId: messages.gmailMessageId })
          .from(messages)
          .where(
            and(
              eq(messages.mailboxId, mailboxId),
              inArray(messages.gmailMessageId, chunkIds)
            )
          );
        for (const r of existingRows) {
          if (r.gmailMessageId) existingSet.add(r.gmailMessageId);
        }
      }

      const missingItems = uniqueDiscoveredItems.filter(
        (m) => !existingSet.has(m.id)
      );
      const totalMessages = uniqueDiscoveredItems.length;
      const alreadySyncedCount = totalMessages - missingItems.length;

      // Phase B: Resumable Paced Chunk Ingestion (Newest-First)
      if (missingItems.length > 0) {
        await updateAndBroadcastProgress(
          db,
          syncState.id,
          organizationId,
          mailboxId,
          {
            phase: "syncing",
            mode: effectiveSyncType,
            totalMessages,
            syncedMessages: alreadySyncedCount,
            remainingMessages: missingItems.length,
            percentage:
              totalMessages > 0
                ? Math.round((alreadySyncedCount / totalMessages) * 100)
                : 0,
            updatedAt: new Date().toISOString(),
          }
        );
      }

      let processedMissing = 0;
      for (const item of missingItems) {
        const ingestOne = async () => {
          const fullMsg = await getMessage(
            mailboxId,
            item.id,
            "full",
            organizationId
          );
          latestHistoryId = updateMaxHistoryId(
            latestHistoryId,
            fullMsg.historyId
          );
          const parsed = parseGmailMessage(fullMsg);
          await ingestParsedEmail(mailboxId, parsed, organizationId);
          syncedMessagesCount++;
        };

        try {
          await ingestOne();
        } catch (itemErr) {
          if (itemErr instanceof GmailApiError && itemErr.isRateLimited) {
            const resumeAt = new Date(
              Date.now() + RATE_LIMIT_COOLDOWN_MS
            ).toISOString();
            await updateAndBroadcastProgress(
              db,
              syncState.id,
              organizationId,
              mailboxId,
              {
                phase: "rate_limited_wait",
                mode: effectiveSyncType,
                totalMessages,
                syncedMessages: alreadySyncedCount + processedMissing,
                remainingMessages: Math.max(
                  0,
                  totalMessages - (alreadySyncedCount + processedMissing)
                ),
                percentage:
                  totalMessages > 0
                    ? Math.round(
                        ((alreadySyncedCount + processedMissing) /
                          totalMessages) *
                          100
                      )
                    : 0,
                resumeAfter: resumeAt,
                updatedAt: new Date().toISOString(),
              }
            );
            await sleep(RATE_LIMIT_COOLDOWN_MS);
            try {
              await ingestOne();
            } catch (retryErr) {
              console.error(
                `[gmail-sync] Failed after quota cooldown for message ${item.id}:`,
                retryErr
              );
            }
          } else {
            console.error(
              `[gmail-sync] Failed to ingest message ${item.id} during ${effectiveSyncType} sync:`,
              itemErr
            );
          }
        }

        processedMissing++;

        if (
          processedMissing % PROGRESS_BATCH_SIZE === 0 ||
          processedMissing === missingItems.length
        ) {
          const syncedSoFar = alreadySyncedCount + processedMissing;
          await updateAndBroadcastProgress(
            db,
            syncState.id,
            organizationId,
            mailboxId,
            {
              phase: "syncing",
              mode: effectiveSyncType,
              totalMessages,
              syncedMessages: syncedSoFar,
              remainingMessages: Math.max(0, totalMessages - syncedSoFar),
              percentage:
                totalMessages > 0
                  ? Math.min(100, Math.round((syncedSoFar / totalMessages) * 100))
                  : 100,
              updatedAt: new Date().toISOString(),
            }
          );

          if (processedMissing % 60 === 0 && syncedMessagesCount > 0) {
            await publishTenantRealtimeEvent(
              db,
              organizationId,
              "conversation.updated",
              { mailboxId, syncedSoFar }
            );
          }
        }

        if (processedMissing < missingItems.length) {
          await sleep(PACE_DELAY_MS);
        }
      }

      // Ensure we capture the newest message's historyId even when 0 missing items needed download
      if (!latestHistoryId && uniqueDiscoveredItems[0]?.id) {
        try {
          const newestMsg = await getMessage(
            mailboxId,
            uniqueDiscoveredItems[0].id,
            "metadata",
            organizationId
          );
          latestHistoryId = updateMaxHistoryId(
            latestHistoryId,
            newestMsg.historyId
          );
        } catch {
          // Non-fatal
        }
      }

      // Phase C: Reconcile Permanently Deleted & Trashed Gmail Emails
      if (fullScanCompleted) {
        await updateAndBroadcastProgress(
          db,
          syncState.id,
          organizationId,
          mailboxId,
          {
            phase: "reconciling",
            mode: effectiveSyncType,
            totalMessages,
            syncedMessages: totalMessages,
            remainingMessages: 0,
            percentage: 99,
            updatedAt: new Date().toISOString(),
          }
        );

        const convMessageRows = await db
          .select({
            conversationId: messages.conversationId,
            gmailMessageId: messages.gmailMessageId,
            convState: conversations.state,
            gmailThreadId: conversations.gmailThreadId,
          })
          .from(messages)
          .innerJoin(conversations, eq(messages.conversationId, conversations.id))
          .where(
            and(
              eq(messages.mailboxId, mailboxId),
              eq(conversations.organizationId, organizationId),
              isNotNull(messages.gmailMessageId)
            )
          );

        // Group real Gmail message IDs per conversation (preserve simulated & manual tickets)
        const convToRealMsgIds = new Map<
          string,
          { state: string; ids: string[] }
        >();
        for (const row of convMessageRows) {
          if (
            isSyntheticGmailId(row.gmailMessageId) ||
            (row.gmailThreadId && isSyntheticGmailId(row.gmailThreadId))
          ) {
            continue;
          }
          const existing = convToRealMsgIds.get(row.conversationId);
          if (existing) {
            if (row.gmailMessageId) existing.ids.push(row.gmailMessageId);
          } else {
            convToRealMsgIds.set(row.conversationId, {
              state: row.convState,
              ids: row.gmailMessageId ? [row.gmailMessageId] : [],
            });
          }
        }

        const convIdsToDelete: string[] = [];
        for (const [convId, info] of convToRealMsgIds.entries()) {
          if (info.state === "deleted" || info.ids.length === 0) continue;

          // Move to Deleted if ALL real Gmail messages in this thread are missing from Gmail OR in Gmail Trash
          const hasAnyLiveNonTrashMsg = info.ids.some(
            (gid) =>
              liveGmailSet.has(gid) &&
              (!trashScanCompleted || !trashedIdSet.has(gid))
          );

          if (!hasAnyLiveNonTrashMsg) {
            convIdsToDelete.push(convId);
          }
        }

        // Cloudflare D1 limits bound SQL parameters to 100 per query; batch by 80
        for (let i = 0; i < convIdsToDelete.length; i += 80) {
          const chunk = convIdsToDelete.slice(i, i + 80);
          await db
            .update(conversations)
            .set({ state: "deleted", updatedAt: new Date() })
            .where(inArray(conversations.id, chunk));
        }

        updatedEventsCount += convIdsToDelete.length;
        if (convIdsToDelete.length > 0) {
          console.log(
            `[gmail-sync] Reconciled ${convIdsToDelete.length} deleted/trashed Gmail conversations for ${mailbox.email}`
          );
        }
      }

      const finalProgress: MailboxSyncProgress = {
        phase: "idle",
        mode: effectiveSyncType,
        totalMessages,
        syncedMessages: totalMessages,
        remainingMessages: 0,
        percentage: 100,
        updatedAt: new Date().toISOString(),
      };

      await db
        .update(mailboxSyncStates)
        .set({
          initialSyncCompleted: true,
          lastHistoryId: latestHistoryId || pubsubHistoryId || "1",
          syncStatus: "idle",
          syncProgress: finalProgress,
          lastSuccessfulSyncAt: new Date(),
          lastSyncError: null,
          consecutiveFailures: 0,
          updatedAt: new Date(),
        })
        .where(eq(mailboxSyncStates.id, syncState.id));

      await publishTenantRealtimeEvent(
        db,
        organizationId,
        "mailbox.sync_progress",
        {
          mailboxId,
          syncProgress: finalProgress,
        }
      );

      if (syncedMessagesCount > 0 || updatedEventsCount > 0) {
        await publishTenantRealtimeEvent(
          db,
          organizationId,
          "conversation.updated",
          {
            mailboxId,
            syncedMessagesCount,
            updatedEventsCount,
          }
        );
      }
    } else {
      // Incremental Sync (with Full Two-Way History: messageAdded, messageDeleted, labelAdded, labelRemoved)
      const startHistoryId = syncState.lastHistoryId || pubsubHistoryId || "1";
      console.log(
        `[gmail-sync] Running incremental sync for ${mailbox.email} from historyId ${startHistoryId}`
      );

      try {
        let pageToken: string | undefined;
        do {
          const historyRes = await listHistory(
            mailboxId,
            startHistoryId,
            pageToken,
            organizationId
          );
          pageToken = historyRes.nextPageToken;
          latestHistoryId = updateMaxHistoryId(
            latestHistoryId,
            historyRes.historyId
          );

          const records = historyRes.history || [];
          for (const rec of records) {
            const added = rec.messagesAdded || [];
            for (const item of added) {
              if (item.message?.id) {
                try {
                  const fullMsg = await getMessage(
                    mailboxId,
                    item.message.id,
                    "full",
                    organizationId
                  );
                  latestHistoryId = updateMaxHistoryId(
                    latestHistoryId,
                    fullMsg.historyId
                  );
                  const parsed = parseGmailMessage(fullMsg);
                  await ingestParsedEmail(mailboxId, parsed, organizationId);
                  syncedMessagesCount++;
                } catch (msgErr) {
                  console.error(
                    `[gmail-sync] Failed to ingest incremental message ${item.message.id}:`,
                    msgErr
                  );
                }
              }
            }
          }

          // Process deletions & label updates from Gmail -> HelpDesk
          updatedEventsCount += await processHistorySideEffects(
            db,
            mailboxId,
            organizationId,
            records
          );
        } while (pageToken);

        await db
          .update(mailboxSyncStates)
          .set({
            lastHistoryId: latestHistoryId || pubsubHistoryId || startHistoryId,
            syncStatus: "idle",
            lastSuccessfulSyncAt: new Date(),
            lastSyncError: null,
            consecutiveFailures: 0,
            updatedAt: new Date(),
          })
          .where(eq(mailboxSyncStates.id, syncState.id));

        if (syncedMessagesCount > 0 || updatedEventsCount > 0) {
          await publishTenantRealtimeEvent(
            db,
            organizationId,
            "conversation.updated",
            {
              mailboxId,
              syncedMessagesCount,
              updatedEventsCount,
            }
          );
        }
      } catch (err: unknown) {
        if (err instanceof GmailApiError && err.isHistoryExpired) {
          console.warn(
            `[gmail-sync] HistoryId ${startHistoryId} expired for ${mailbox.email}. Running recovery sync...`
          );
          const recoveryRes = await listMessages(
            mailboxId,
            undefined,
            100,
            undefined,
            organizationId,
            true
          );
          for (const item of recoveryRes.messages || []) {
            try {
              const fullMsg = await getMessage(
                mailboxId,
                item.id,
                "full",
                organizationId
              );
              latestHistoryId = updateMaxHistoryId(
                latestHistoryId,
                fullMsg.historyId
              );
              const parsed = parseGmailMessage(fullMsg);
              await ingestParsedEmail(mailboxId, parsed, organizationId);
              syncedMessagesCount++;
            } catch {
              // Ignore duplicate
            }
          }

          await db
            .update(mailboxSyncStates)
            .set({
              lastHistoryId: latestHistoryId || "1",
              syncStatus: "idle",
              lastSuccessfulSyncAt: new Date(),
              lastSyncError: null,
              consecutiveFailures: 0,
              updatedAt: new Date(),
            })
            .where(eq(mailboxSyncStates.id, syncState.id));

          if (syncedMessagesCount > 0) {
            await publishTenantRealtimeEvent(
              db,
              organizationId,
              "conversation.updated",
              { mailboxId, syncedMessagesCount }
            );
          }
        } else {
          throw err;
        }
      }
    }

    await db.insert(syncLogs).values({
      organizationId,
      mailboxId,
      syncType: effectiveSyncType,
      status: "completed",
      startHistoryId: startingHistoryId,
      endHistoryId: latestHistoryId || null,
      messagesProcessed: syncedMessagesCount + updatedEventsCount,
      durationMs: Date.now() - startTime,
    });

    return {
      syncedMessagesCount,
      updatedEventsCount,
      newHistoryId: latestHistoryId,
    };
  } catch (syncErr: unknown) {
    const errorMsg =
      syncErr instanceof Error ? syncErr.message : String(syncErr);
    console.error(`[gmail-sync] Sync error for mailbox ${mailboxId}:`, errorMsg);

    await db
      .update(mailboxSyncStates)
      .set({
        syncStatus: "error",
        lastSyncError: errorMsg,
        syncProgress: null,
        consecutiveFailures: sql`${mailboxSyncStates.consecutiveFailures} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(mailboxSyncStates.id, syncState.id));

    await publishTenantRealtimeEvent(
      db,
      organizationId,
      "mailbox.sync_progress",
      {
        mailboxId,
        syncProgress: null,
        error: errorMsg,
      }
    );

    await db.insert(syncLogs).values({
      organizationId,
      mailboxId,
      syncType: effectiveSyncType,
      status: "failed",
      startHistoryId: startingHistoryId,
      endHistoryId: latestHistoryId || null,
      messagesProcessed: syncedMessagesCount + updatedEventsCount,
      durationMs: Date.now() - startTime,
      errorMessage: errorMsg,
    });

    throw syncErr;
  }
}

/**
 * Daily maintenance job: renews Gmail Pub/Sub watches and Microsoft Graph subscriptions.
 */
export async function renewAllMailboxWatches(): Promise<{ renewed: number }> {
  const topicName =
    process.env.GOOGLE_PUBSUB_TOPIC ||
    (process.env.GOOGLE_CLOUD_PROJECT_ID && process.env.GOOGLE_PUBSUB_TOPIC_NAME
      ? `projects/${process.env.GOOGLE_CLOUD_PROJECT_ID}/topics/${process.env.GOOGLE_PUBSUB_TOPIC_NAME}`
      : process.env.GOOGLE_PUBSUB_TOPIC_NAME || "");
  const gmailWatchConfigured =
    Boolean(topicName) && !topicName.includes("your-gcp-project-id");

  if (!gmailWatchConfigured) {
    console.log(
      "[mailbox-watch] GOOGLE_PUBSUB_TOPIC not configured — Gmail watch renewal skipped."
    );
  }

  const allOrgs = await publicDb
    .select({ id: organizations.id })
    .from(organizations);

  let renewedCount = 0;

  // Lazy import to avoid circular deps at module load
  const { renewMailSubscription } = await import("@/lib/outlook/client");

  for (const org of allOrgs) {
    const db = getTenantDb(org.id);
    let orgMailboxes: Array<{
      id: string;
      organizationId: string;
      email: string;
      provider: string;
    }> = [];
    try {
      orgMailboxes = await db
        .select({
          id: mailboxes.id,
          organizationId: mailboxes.organizationId,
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
            eq(mailboxes.isActive, true),
            eq(mailboxConnections.status, "connected")
          )
        );
    } catch {
      continue;
    }

    for (const mb of orgMailboxes) {
      const watchStart = Date.now();
      try {
        if (mb.provider === "outlook_oauth") {
          const [watch] = await db
            .select()
            .from(gmailWatchStates)
            .where(eq(gmailWatchStates.mailboxId, mb.id))
            .limit(1);
          if (!watch?.topicName) continue;

          const sub = await renewMailSubscription({
            mailboxId: mb.id,
            organizationId: mb.organizationId,
            subscriptionId: watch.topicName,
          });
          const expirationDate = new Date(sub.expirationDateTime);
          await db
            .update(gmailWatchStates)
            .set({
              expirationAt: expirationDate,
              status: "active",
              lastRenewedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(gmailWatchStates.mailboxId, mb.id));

          await db.insert(syncLogs).values({
            organizationId: mb.organizationId,
            mailboxId: mb.id,
            syncType: "watch_renewal",
            status: "completed",
            messagesProcessed: 0,
            durationMs: Date.now() - watchStart,
          });
          renewedCount++;
          continue;
        }

        if (!gmailWatchConfigured) continue;
        if (
          mb.provider !== "gmail_oauth" &&
          mb.provider !== "workspace_delegation"
        ) {
          continue;
        }

        const res = await watchMailbox(mb.id, topicName, mb.organizationId);
        const expirationDate = new Date(Number(res.expiration));

        await db
          .insert(gmailWatchStates)
          .values({
            organizationId: mb.organizationId,
            mailboxId: mb.id,
            topicName,
            historyId: res.historyId,
            expirationAt: expirationDate,
            status: "active",
            lastRenewedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: gmailWatchStates.mailboxId,
            set: {
              topicName,
              historyId: res.historyId,
              expirationAt: expirationDate,
              status: "active",
              lastRenewedAt: new Date(),
              updatedAt: new Date(),
            },
          });

        await db.insert(syncLogs).values({
          organizationId: mb.organizationId,
          mailboxId: mb.id,
          syncType: "watch_renewal",
          status: "completed",
          endHistoryId: res.historyId,
          messagesProcessed: 0,
          durationMs: Date.now() - watchStart,
        });

        renewedCount++;
      } catch (watchErr) {
        const errText =
          watchErr instanceof Error ? watchErr.message : String(watchErr);
        console.error(
          `[mailbox-watch] Failed to renew watch for mailbox ${mb.email}:`,
          errText
        );
        await db.insert(syncLogs).values({
          organizationId: mb.organizationId,
          mailboxId: mb.id,
          syncType: "watch_renewal",
          status: "failed",
          messagesProcessed: 0,
          durationMs: Date.now() - watchStart,
          errorMessage: errText,
        });
      }
    }
  }

  return { renewed: renewedCount };
}

/**
 * Periodic reconciliation job: catches up any active mailboxes that missed a Pub/Sub push.
 */
export async function reconcileAllActiveMailboxes(): Promise<{ reconciled: number }> {
  const allOrgs = await publicDb
    .select({ id: organizations.id })
    .from(organizations);

  const { processOutlookSyncJob } = await import("./outlook-sync");
  const { processZohoSyncJob } = await import("./zoho-sync");

  let reconciled = 0;
  for (const org of allOrgs) {
    const db = getTenantDb(org.id);
    let orgMailboxes: Array<{
      id: string;
      organizationId: string;
      email: string;
      provider: string;
    }> = [];
    try {
      orgMailboxes = await db
        .select({
          id: mailboxes.id,
          organizationId: mailboxes.organizationId,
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
            eq(mailboxes.isActive, true),
            eq(mailboxConnections.status, "connected")
          )
        );
    } catch {
      continue;
    }

    for (const mb of orgMailboxes) {
      try {
        if (mb.provider === "outlook_oauth") {
          await processOutlookSyncJob({
            organizationId: mb.organizationId,
            mailboxId: mb.id,
            mode: "reconciliation",
            source: "periodic_reconciliation",
          });
        } else if (mb.provider === "zoho_oauth") {
          await processZohoSyncJob({
            organizationId: mb.organizationId,
            mailboxId: mb.id,
            mode: "reconciliation",
            source: "periodic_reconciliation",
          });
        } else if (mb.provider === "imap_smtp") {
          continue;
        } else {
          await processGmailSyncJob({
            organizationId: mb.organizationId,
            mailboxId: mb.id,
            mode: "reconciliation",
            source: "periodic_reconciliation",
          });
        }
        reconciled++;
      } catch {
        // Logged inside provider sync job
      }
    }
  }
  return { reconciled };
}

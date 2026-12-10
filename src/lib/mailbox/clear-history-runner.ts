import { and, desc, eq, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import {
  attachments,
  backgroundJobs,
  conversations,
  mailboxSyncStates,
  processedGmailEvents,
} from "@/db/schema";
import { getCfExecutionContext } from "@/cloudflare/env";
import { getStorageAdapter } from "@/lib/storage/adapter";
import { recordAuditLog } from "@/lib/audit";
import { isGmailProvider } from "@/lib/mailbox/types";
import { getMailboxProfile } from "@/lib/gmail/client";
import {
  getLatestOutlookDeltaLinks,
  serializeOutlookDeltaCursor,
} from "@/lib/outlook/client";
import {
  decodeZohoProviderAccountId,
  findInboxFolder,
  findSentFolder,
  listZohoFolders,
  serializeZohoDeltaCursor,
} from "@/lib/zoho/client";
import { QUEUE_NAMES } from "@/workers/queues";
import { runJobById } from "@/workers/boss";

export interface ClearHistoryJobState {
  mailboxId: string;
  orgId: string;
  mailboxEmail: string;
  mailboxName: string;
  status: "running" | "completed" | "failed";
  phase:
    | "counting"
    | "deleting_db"
    | "reanchoring"
    | "deleting_storage"
    | "completed"
    | "failed";
  totalConversations: number;
  deletedConversations: number;
  totalAttachments: number;
  deletedAttachments: number;
  reanchoredCursor: boolean;
  beforeDate: string | null;
  message: string;
  error: string | null;
  startedAt: number;
  completedAt: number | null;
}

export interface ClearHistoryConnectionMeta {
  provider: string | null;
  status: string | null;
  providerAccountId: string | null;
  googleEmail: string | null;
}

export interface StartClearHistoryParams {
  orgId: string;
  userId: string;
  mailboxId: string;
  mailboxName: string;
  mailboxEmail: string;
  beforeDate: Date | null;
  estimatedTotal: number;
  connection: ClearHistoryConnectionMeta | null;
}

interface StoredClearHistoryPayload extends ClearHistoryJobState {
  userId: string;
  connection: ClearHistoryConnectionMeta | null;
  _jobId?: string;
}

const DB_CHUNK_SIZE = 50; // Safe under Cloudflare D1 SQL parameter limits
const MAX_CHUNKS_PER_STEP = 10; // Up to 500 conversations per Worker step
const STALE_LOCK_MS = 60_000;

export function buildSyncedConversationConditions(
  orgId: string,
  mailboxId: string,
  beforeDate: Date | null
) {
  const conditions = [
    eq(conversations.organizationId, orgId),
    eq(conversations.mailboxId, mailboxId),
    // Always preserve Help Scout migrated conversations
    or(
      isNull(conversations.externalSource),
      ne(conversations.externalSource, "helpscout")
    ),
  ];

  if (beforeDate) {
    conditions.push(lt(conversations.createdAt, beforeDate));
  }

  return conditions;
}

function triggerBackgroundJobRun(jobId: string): void {
  const cfCtx = getCfExecutionContext();
  const runner = runJobById(jobId).catch((err) => {
    console.error(`[clear-history] Worker run error for ${jobId}:`, err);
  });
  if (cfCtx?.waitUntil) {
    cfCtx.waitUntil(runner);
  } else {
    void runner;
  }
}

function toPublicState(
  jobRowStatus: string,
  rawPayload: Record<string, unknown> | null | undefined
): ClearHistoryJobState | null {
  if (!rawPayload || typeof rawPayload.mailboxId !== "string") {
    return null;
  }
  const p = rawPayload as unknown as StoredClearHistoryPayload;
  const normalizedStatus: ClearHistoryJobState["status"] =
    jobRowStatus === "completed"
      ? "completed"
      : jobRowStatus === "failed" || jobRowStatus === "cancelled"
        ? "failed"
        : "running";

  return {
    mailboxId: p.mailboxId,
    orgId: p.orgId,
    mailboxEmail: p.mailboxEmail || "",
    mailboxName: p.mailboxName || "",
    status: normalizedStatus,
    phase: p.phase || (normalizedStatus === "completed" ? "completed" : "deleting_db"),
    totalConversations: Number(p.totalConversations || 0),
    deletedConversations: Number(p.deletedConversations || 0),
    totalAttachments: Number(p.totalAttachments || 0),
    deletedAttachments: Number(p.deletedAttachments || 0),
    reanchoredCursor: Boolean(p.reanchoredCursor),
    beforeDate: p.beforeDate ?? null,
    message: String(p.message || ""),
    error: p.error ?? null,
    startedAt: Number(p.startedAt || Date.now()),
    completedAt: p.completedAt ?? null,
  };
}

function toDbPayload(state: StoredClearHistoryPayload): Record<string, unknown> {
  const clone: Record<string, unknown> = { ...state };
  delete clone._jobId;
  return clone;
}

export async function isMailboxClearHistoryRunning(
  orgId: string,
  mailboxId: string
): Promise<boolean> {
  const activeRows = await publicDb
    .select({
      id: backgroundJobs.id,
      payload: backgroundJobs.payload,
    })
    .from(backgroundJobs)
    .where(
      and(
        eq(backgroundJobs.organizationId, orgId),
        eq(backgroundJobs.queueName, QUEUE_NAMES.MAILBOX_CLEAR_HISTORY),
        inArray(backgroundJobs.status, ["pending", "processing"])
      )
    );

  return activeRows.some((r) => r.payload?.mailboxId === mailboxId);
}

export async function getMailboxClearHistoryJob(
  orgId: string,
  mailboxId: string,
  options?: { nudgeIfPending?: boolean }
): Promise<ClearHistoryJobState | null> {
  const recentRows = await publicDb
    .select()
    .from(backgroundJobs)
    .where(
      and(
        eq(backgroundJobs.organizationId, orgId),
        eq(backgroundJobs.queueName, QUEUE_NAMES.MAILBOX_CLEAR_HISTORY)
      )
    )
    .orderBy(desc(backgroundJobs.createdAt))
    .limit(25);

  const match = recentRows.find((r) => r.payload?.mailboxId === mailboxId);
  if (!match) return null;

  if (options?.nudgeIfPending) {
    if (match.status === "pending") {
      triggerBackgroundJobRun(match.id);
    } else if (
      match.status === "processing" &&
      match.lockedAt &&
      Date.now() - new Date(match.lockedAt).getTime() > STALE_LOCK_MS
    ) {
      await publicDb
        .update(backgroundJobs)
        .set({
          status: "pending",
          lockedAt: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(backgroundJobs.id, match.id),
            eq(backgroundJobs.status, "processing")
          )
        );
      triggerBackgroundJobRun(match.id);
    }
  }

  return toPublicState(match.status, match.payload);
}

export async function startBackgroundClearHistory(
  params: StartClearHistoryParams
): Promise<ClearHistoryJobState> {
  const activeRows = await publicDb
    .select()
    .from(backgroundJobs)
    .where(
      and(
        eq(backgroundJobs.organizationId, params.orgId),
        eq(backgroundJobs.queueName, QUEUE_NAMES.MAILBOX_CLEAR_HISTORY),
        inArray(backgroundJobs.status, ["pending", "processing"])
      )
    )
    .orderBy(desc(backgroundJobs.createdAt))
    .limit(10);

  const existing = activeRows.find((r) => r.payload?.mailboxId === params.mailboxId);
  if (existing) {
    if (existing.status === "pending") {
      triggerBackgroundJobRun(existing.id);
    }
    return toPublicState(existing.status, existing.payload)!;
  }

  const initialPayload: StoredClearHistoryPayload = {
    mailboxId: params.mailboxId,
    orgId: params.orgId,
    mailboxEmail: params.mailboxEmail,
    mailboxName: params.mailboxName,
    status: "running",
    phase: "counting",
    totalConversations: params.estimatedTotal,
    deletedConversations: 0,
    totalAttachments: 0,
    deletedAttachments: 0,
    reanchoredCursor: false,
    beforeDate: params.beforeDate ? params.beforeDate.toISOString() : null,
    message: `Preparing to clear ${params.estimatedTotal.toLocaleString()} synced conversation${params.estimatedTotal === 1 ? "" : "s"} for ${params.mailboxEmail}...`,
    error: null,
    startedAt: Date.now(),
    completedAt: null,
    userId: params.userId,
    connection: params.connection,
  };

  const [created] = await publicDb
    .insert(backgroundJobs)
    .values({
      queueName: QUEUE_NAMES.MAILBOX_CLEAR_HISTORY,
      organizationId: params.orgId,
      payload: toDbPayload(initialPayload),
      status: "pending",
      attempts: 0,
      maxAttempts: 5,
      runAt: new Date(),
    })
    .returning({ id: backgroundJobs.id });

  if (created?.id) {
    triggerBackgroundJobRun(created.id);
  }

  return toPublicState("pending", toDbPayload(initialPayload))!;
}

/**
 * Processes up to MAX_CHUNKS_PER_STEP chunks per invocation so large mailboxes
 * finish reliably inside Cloudflare Workers + D1 without timeouts or SQL param overflows.
 */
export async function processClearHistoryJobStep(
  rawPayload: Record<string, unknown>
): Promise<void> {
  const payload: StoredClearHistoryPayload = {
    ...(rawPayload as unknown as StoredClearHistoryPayload),
  };
  const jobId = payload._jobId ? String(payload._jobId) : "";
  const { orgId, userId, mailboxId, mailboxEmail, connection } = payload;
  const beforeDate = payload.beforeDate ? new Date(payload.beforeDate) : null;

  const persistPayload = async (
    extraFields: Partial<typeof backgroundJobs.$inferInsert> = {}
  ) => {
    if (!jobId) return;
    await publicDb
      .update(backgroundJobs)
      .set({
        payload: toDbPayload(payload),
        updatedAt: new Date(),
        ...extraFields,
      })
      .where(eq(backgroundJobs.id, jobId));
  };

  try {
    const db = getTenantDb(orgId);
    const storage = getStorageAdapter();
    const conditions = buildSyncedConversationConditions(
      orgId,
      mailboxId,
      beforeDate
    );

    payload.phase = "deleting_db";

    for (let step = 0; step < MAX_CHUNKS_PER_STEP; step++) {
      const chunkRows = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(and(...conditions))
        .limit(DB_CHUNK_SIZE);

      if (chunkRows.length === 0) {
        break;
      }

      const chunkIds = chunkRows.map((r) => r.id);

      const attRows = await db
        .select({ storageKey: attachments.storageKey })
        .from(attachments)
        .where(inArray(attachments.conversationId, chunkIds));

      const uniqueKeys = Array.from(
        new Set(
          attRows
            .map((a) => a.storageKey)
            .filter((k): k is string => Boolean(k))
        )
      );

      if (uniqueKeys.length > 0) {
        payload.totalAttachments += uniqueKeys.length;
        await storage.deleteMany(uniqueKeys).catch((err) => {
          console.warn(
            `[clear-history] R2 storage cleanup warning for ${mailboxEmail}:`,
            err instanceof Error ? err.message : String(err)
          );
        });
        payload.deletedAttachments += uniqueKeys.length;
      }

      // Cascade delete inside D1 only; never triggers Gmail/Outlook/Zoho trash writeback
      await db
        .delete(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            inArray(conversations.id, chunkIds)
          )
        );

      payload.deletedConversations += chunkIds.length;
      if (payload.deletedConversations > payload.totalConversations) {
        payload.totalConversations = payload.deletedConversations;
      }
      payload.message = `Removing synced conversations (${payload.deletedConversations.toLocaleString()}/${Math.max(1, payload.totalConversations).toLocaleString()})...`;
      await persistPayload();
    }

    // Check if more matching conversations remain for another Worker step
    const remainingRows = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(and(...conditions))
      .limit(1);

    if (remainingRows.length > 0) {
      await persistPayload({
        status: "pending",
        runAt: new Date(),
        lockedAt: null,
        attempts: 0,
      });
      return;
    }

    // Finalize: When clearing ALL synced history, clear idempotency log & re-anchor cursor to NOW
    if (!beforeDate) {
      payload.phase = "reanchoring";
      payload.message = "Resetting sync cursor to new emails only...";
      await persistPayload();

      await db
        .delete(processedGmailEvents)
        .where(
          and(
            eq(processedGmailEvents.organizationId, orgId),
            eq(processedGmailEvents.mailboxId, mailboxId)
          )
        );

      if (connection?.status === "connected") {
        const provider = connection.provider || "gmail_oauth";
        const now = new Date();
        let nextHistoryId: string | null = null;

        try {
          if (isGmailProvider(provider)) {
            const profile = await getMailboxProfile(mailboxId, orgId);
            if (profile?.historyId) {
              nextHistoryId = profile.historyId;
            }
          } else if (provider === "outlook_oauth") {
            const cursor = await getLatestOutlookDeltaLinks({
              mailboxId,
              organizationId: orgId,
              mailboxEmail,
            });
            if (cursor.inboxDeltaLink) {
              nextHistoryId = serializeOutlookDeltaCursor(cursor);
            }
          } else if (provider === "zoho_oauth") {
            const decoded = decodeZohoProviderAccountId(
              connection.providerAccountId
            );
            if (decoded?.accountId) {
              const folders = await listZohoFolders({
                mailboxId,
                organizationId: orgId,
                accountId: decoded.accountId,
              });
              const inboxFolder = findInboxFolder(folders);
              const sentFolder = findSentFolder(folders);
              const nowMs = now.getTime();
              nextHistoryId = serializeZohoDeltaCursor({
                dc: decoded.dc,
                accountId: decoded.accountId,
                inboxFolderId: inboxFolder?.folderId || null,
                sentFolderId: sentFolder?.folderId || null,
                lastInboxReceivedTime: nowMs,
                lastSentReceivedTime: nowMs,
              });
            }
          }

          if (nextHistoryId) {
            await db
              .insert(mailboxSyncStates)
              .values({
                organizationId: orgId,
                mailboxId,
                lastHistoryId: nextHistoryId,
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
                  lastHistoryId: nextHistoryId,
                  initialSyncCompleted: true,
                  syncStatus: "idle",
                  lastSuccessfulSyncAt: now,
                  lastSyncError: null,
                  consecutiveFailures: 0,
                  syncProgress: null,
                  updatedAt: now,
                },
              });
            payload.reanchoredCursor = true;
          }
        } catch (cursorErr) {
          console.warn(
            `[clear-history] Local history cleared, but cursor re-anchor warning for ${mailboxEmail}:`,
            cursorErr
          );
        }
      }
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: userId,
      action: "mailbox.synced_history_cleared",
      entityType: "mailbox",
      entityId: mailboxId,
      metadata: {
        email: mailboxEmail,
        deletedConversationsCount: payload.deletedConversations,
        deletedAttachmentsCount: payload.deletedAttachments,
        beforeDate: beforeDate ? beforeDate.toISOString() : null,
        reanchoredCursor: payload.reanchoredCursor,
      },
    });

    payload.status = "completed";
    payload.phase = "completed";
    payload.completedAt = Date.now();
    payload.message = `Cleared ${payload.deletedConversations.toLocaleString()} synced conversation${payload.deletedConversations === 1 ? "" : "s"} for ${mailboxEmail} in HelpDesk${payload.reanchoredCursor ? " and reset sync to new emails only" : ""}. Your Gmail/Outlook/Zoho inbox was untouched.`;
    await persistPayload();
  } catch (error) {
    const errMsg =
      error instanceof Error
        ? error.message
        : "Failed to clear synced mailbox history.";
    payload.status = "failed";
    payload.phase = "failed";
    payload.error = errMsg;
    payload.message = errMsg;
    payload.completedAt = Date.now();
    await persistPayload({
      status: "failed",
      lastError: errMsg.slice(0, 1000),
    });
  }
}

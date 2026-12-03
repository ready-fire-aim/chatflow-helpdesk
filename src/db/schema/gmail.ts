import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { mailboxes } from "./mailboxes";
import { idColumn, tenantIdColumn, timestamps } from "./_helpers";

export interface MailboxSyncProgress {
  phase: "discovering" | "syncing" | "reconciling" | "rate_limited_wait" | "idle";
  mode?: "initial" | "full" | "incremental" | "reconciliation";
  totalMessages: number;
  syncedMessages: number;
  remainingMessages: number;
  percentage: number;
  resumeAfter?: string | null;
  updatedAt: string;
}

/**
 * 4. MAILBOX SYNCHRONIZATION & PROVIDER WATCH STATE
 * lastHistoryId is provider-agnostic text:
 * - Gmail: historyId
 * - Outlook/M365: Graph @odata.deltaLink URL or JSON of inbox/sent links
 * - Zoho: JSON { lastInboxTimestamp, lastSentTimestamp }
 * - IMAP: JSON { inboxUidValidity, inboxLastUid, sentUidValidity, sentLastUid }
 */
export const mailboxSyncStates = sqliteTable(
  "mailbox_sync_states",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    mailboxId: text("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    lastHistoryId: text("last_history_id"),
    initialSyncCompleted: integer("initial_sync_completed", { mode: "boolean" })
      .default(false)
      .notNull(),
    syncStatus: text("sync_status")
      .default("idle")
      .notNull(), // 'idle' | 'syncing' | 'recovering' | 'error'
    lastSuccessfulSyncAt: integer("last_successful_sync_at", { mode: "timestamp_ms" }),
    lastSyncAttemptAt: integer("last_sync_attempt_at", { mode: "timestamp_ms" }),
    lastSyncError: text("last_sync_error"),
    consecutiveFailures: integer("consecutive_failures").default(0).notNull(),
    syncProgress: text("sync_progress", { mode: "json" }).$type<MailboxSyncProgress | null>(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("mailbox_sync_states_mailbox_idx").on(table.mailboxId),
    index("mailbox_sync_states_org_status_idx").on(
      table.organizationId,
      table.syncStatus
    ),
  ]
);

export const gmailWatchStates = sqliteTable(
  "gmail_watch_states",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    mailboxId: text("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    topicName: text("topic_name").notNull(),
    historyId: text("history_id"),
    expirationAt: integer("expiration_at", { mode: "timestamp_ms" }),
    lastRenewedAt: integer("last_renewed_at", { mode: "timestamp_ms" }),
    lastRenewalError: text("last_renewal_error"),
    status: text("status").default("active").notNull(), // 'active' | 'expiring_soon' | 'expired' | 'failed'
    ...timestamps,
  },
  (table) => [
    uniqueIndex("gmail_watch_states_mailbox_idx").on(table.mailboxId),
    index("gmail_watch_states_expiration_idx").on(table.expirationAt),
  ]
);

export const syncLogs = sqliteTable(
  "sync_logs",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    mailboxId: text("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    syncType: text("sync_type").notNull(), // 'initial' | 'incremental' | 'reconciliation' | 'watch_renewal'
    status: text("status").notNull(), // 'started' | 'completed' | 'failed'
    startHistoryId: text("start_history_id"),
    endHistoryId: text("end_history_id"),
    messagesProcessed: integer("messages_processed").default(0).notNull(),
    durationMs: integer("duration_ms"),
    errorMessage: text("error_message"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("sync_logs_org_mailbox_created_idx").on(
      table.organizationId,
      table.mailboxId,
      table.createdAt
    ),
  ]
);

/**
 * Idempotency registry ensuring a Gmail message or Pub/Sub event is never processed twice per mailbox.
 */
export const processedGmailEvents = sqliteTable(
  "processed_gmail_events",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    mailboxId: text("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    gmailMessageId: text("gmail_message_id").notNull(),
    gmailThreadId: text("gmail_thread_id"),
    historyId: text("history_id"),
    processedAt: integer("processed_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("processed_gmail_events_mailbox_msg_idx").on(
      table.mailboxId,
      table.gmailMessageId
    ),
  ]
);


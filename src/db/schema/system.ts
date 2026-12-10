import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { organizations } from "./tenants";
import { users } from "./auth";
import { idColumn, tenantIdColumn, timestamps } from "./_helpers";

/**
 * 14. SYSTEM SETTINGS, AUDIT LOGS, TRANSACTIONAL OUTBOX & MIGRATION JOBS
 */
export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: idColumn(),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "cascade",
    }),
    actorUserId: text("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    action: text("action").notNull(), // e.g., 'mailbox.connected', 'role.updated', 'conversation.merged', 'tenant.settings_updated'
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    metadata: text("metadata", { mode: "json" }).$type<Record<string, unknown>>().default({}),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("audit_logs_org_created_idx").on(
      table.organizationId,
      table.createdAt
    ),
    index("audit_logs_org_action_idx").on(table.organizationId, table.action),
  ]
);

/**
 * Global or per-tenant key-value settings.
 */
export const systemSettings = sqliteTable(
  "system_settings",
  {
    id: idColumn(),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "cascade",
    }),
    key: text("key").notNull(),
    value: text("value", { mode: "json" }).notNull(),
    description: text("description"),
    updatedByUserId: text("updated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("system_settings_org_key_idx").on(
      table.organizationId,
      table.key
    ),
  ]
);

export const integrationLogs = sqliteTable(
  "integration_logs",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    provider: text("provider").notNull(), // 'gmail_api' | 'google_pubsub' | 'helpscout_migration' | 'freescout_migration'
    operation: text("operation").notNull(),
    status: text("status").notNull(), // 'success' | 'error' | 'rate_limited'
    statusCode: integer("status_code"),
    requestSummary: text("request_summary", { mode: "json" }),
    errorMessage: text("error_message"),
    durationMs: integer("duration_ms"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("integration_logs_org_provider_created_idx").on(
      table.organizationId,
      table.provider,
      table.createdAt
    ),
  ]
);

/**
 * Transactional Outbox Pattern table.
 * Written inside the same DB transaction as domain mutations and polled by pg-boss worker dispatcher.
 */
export const outboxEvents = sqliteTable(
  "outbox_events",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    queueName: text("queue_name").notNull(), // 'workflow.evaluate', 'sla.recalculate', 'notification.dispatch', 'realtime.broadcast'
    eventType: text("event_type").notNull(),
    payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    status: text("status").default("pending").notNull(), // 'pending' | 'dispatched' | 'failed'
    attempts: integer("attempts").default(0).notNull(),
    lastError: text("last_error"),
    processedAt: integer("processed_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("outbox_events_pending_idx").on(table.status, table.createdAt),
    index("outbox_events_org_status_idx").on(table.organizationId, table.status),
  ]
);

/**
 * Tracks Help Scout v2 API & FreeScout Database migration runs per tenant.
 */
export const migrationJobs = sqliteTable(
  "migration_jobs",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    sourcePlatform: text("source_platform").notNull(), // 'helpscout' | 'freescout'
    mode: text("mode").default("full").notNull(), // 'full' | 'delta'
    status: text("status").default("pending").notNull(), // 'pending' | 'running' | 'completed' | 'failed' | 'paused'
    progress: text("progress", { mode: "json" })
      .$type<{
        mailboxesImported: number;
        customersImported: number;
        conversationsImported: number;
        messagesImported: number;
        kbArticlesImported: number;
        lastCursor?: string;
        percent?: number;
        message?: string;
        phase?: string;
        processedConversations?: number;
        totalConversations?: number;
        notesImported?: number;
        attachmentsImported?: number;
        companiesImported?: number;
        tagsImported?: number;
        assignedConversationsCount?: number;
        matchedTeamMembersCount?: number;
        mentionsLinkedCount?: number;
        messagesAttributedCount?: number;
        tagsLinkedCount?: number;
        syncMissingTags?: boolean;
        overwriteExistingAssignees?: boolean;
        currentPage?: number;
        totalPages?: number;
        scope?: string;
        summaryMessage?: string;
        perMailbox?: Array<{
          hsMailboxId: number;
          hsMailboxName: string;
          targetMailboxName: string;
          conversationsCount: number;
        }>;
      }>()
      .default({
        mailboxesImported: 0,
        customersImported: 0,
        conversationsImported: 0,
        messagesImported: 0,
        kbArticlesImported: 0,
      }),
    errorLog: text("error_log", { mode: "json" }).$type<string[]>().default([]),
    startedByUserId: text("started_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    completedAt: integer("completed_at", { mode: "timestamp_ms" }),
    ...timestamps,
  },
  (table) => [
    index("migration_jobs_org_status_idx").on(
      table.organizationId,
      table.status
    ),
  ]
);

/**
 * Cloudflare D1-backed background job queue (replaces pg-boss on Workers).
 * Supports delayed jobs (e.g. 15-second Undo Send) via `runAt` and retries via Cron Trigger.
 */
export const backgroundJobs = sqliteTable(
  "background_jobs",
  {
    id: idColumn(),
    queueName: text("queue_name").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    payload: text("payload", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull(),
    status: text("status").default("pending").notNull(), // 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled'
    attempts: integer("attempts").default(0).notNull(),
    maxAttempts: integer("max_attempts").default(3).notNull(),
    runAt: integer("run_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
    lockedAt: integer("locked_at", { mode: "timestamp_ms" }),
    completedAt: integer("completed_at", { mode: "timestamp_ms" }),
    lastError: text("last_error"),
    ...timestamps,
  },
  (table) => [
    index("background_jobs_status_run_idx").on(table.status, table.runAt),
    index("background_jobs_org_queue_idx").on(
      table.organizationId,
      table.queueName,
      table.status
    ),
  ]
);


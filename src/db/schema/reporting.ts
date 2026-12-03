import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { users } from "./auth";
import { mailboxes } from "./mailboxes";
import { customers } from "./customers";
import { conversations } from "./conversations";
import { idColumn, tenantIdColumn, timestamps } from "./_helpers";

/**
 * 13. ADVANCED REPORTING, SCHEDULED EXPORTS & CSAT SURVEYS
 */
export const reportSnapshots = sqliteTable(
  "report_snapshots",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    snapshotDate: text("snapshot_date").notNull(), // YYYY-MM-DD
    mailboxId: text("mailbox_id").references(() => mailboxes.id, {
      onDelete: "cascade",
    }),
    agentUserId: text("agent_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    metrics: text("metrics", { mode: "json" })
      .$type<{
        conversationsCreated: number;
        conversationsClosed: number;
        conversationsReopened: number;
        incomingMessages: number;
        outgoingReplies: number;
        avgFirstResponseSeconds: number | null;
        avgNextResponseSeconds: number | null;
        avgResolutionSeconds: number | null;
        slaEligibleCount: number;
        slaCompliantCount: number;
        slaBreachedCount: number;
        csatResponsesCount: number;
        csatAverageRating: number | null;
      }>()
      .notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("report_snapshots_org_date_mailbox_idx").on(
      table.organizationId,
      table.snapshotDate,
      table.mailboxId
    ),
  ]
);

export const reportSchedules = sqliteTable(
  "report_schedules",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    name: text("name").notNull(),
    reportType: text("report_type").notNull(), // 'overview' | 'volume' | 'agent_performance' | 'sla' | 'csat'
    frequency: text("frequency").notNull(), // 'daily' | 'weekly' | 'monthly'
    recipientEmails: text("recipient_emails", { mode: "json" }).$type<string[]>().notNull(),
    filters: text("filters", { mode: "json" }).$type<Record<string, unknown>>().default({}),
    isActive: integer("is_active", { mode: "boolean" }).default(true).notNull(),
    lastSentAt: integer("last_sent_at", { mode: "timestamp_ms" }),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (table) => [index("report_schedules_org_idx").on(table.organizationId)]
);

export const reportExports = sqliteTable(
  "report_exports",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    reportType: text("report_type").notNull(),
    format: text("format").default("csv").notNull(),
    filters: text("filters", { mode: "json" }).$type<Record<string, unknown>>().default({}),
    status: text("status").default("completed").notNull(), // 'queued' | 'processing' | 'completed' | 'failed'
    storageKey: text("storage_key"),
    requestedByUserId: text("requested_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("report_exports_org_created_idx").on(
      table.organizationId,
      table.createdAt
    ),
  ]
);

export const csatSurveys = sqliteTable(
  "csat_surveys",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    mailboxId: text("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    customerId: text("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    assignedUserId: text("assigned_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    token: text("token").notNull(),
    sentAt: integer("sent_at", { mode: "timestamp_ms" }).$defaultFn(() => new Date()).notNull(),
    respondedAt: integer("responded_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    uniqueIndex("csat_surveys_token_idx").on(table.token),
    index("csat_surveys_org_conv_idx").on(
      table.organizationId,
      table.conversationId
    ),
  ]
);

export const csatResponses = sqliteTable(
  "csat_responses",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    surveyId: text("survey_id")
      .notNull()
      .references(() => csatSurveys.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    mailboxId: text("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    agentUserId: text("agent_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    /**
     * Rating 1-5 scale
     */
    rating: integer("rating").notNull(),
    comment: text("comment"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("csat_responses_survey_idx").on(table.surveyId),
    index("csat_responses_org_agent_idx").on(
      table.organizationId,
      table.agentUserId,
      table.createdAt
    ),
    index("csat_responses_org_created_idx").on(
      table.organizationId,
      table.createdAt
    ),
  ]
);


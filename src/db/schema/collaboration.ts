import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { users } from "./auth";
import { teams } from "./team";
import { mailboxes } from "./mailboxes";
import { conversations } from "./conversations";
import { idColumn, tenantIdColumn, timestamps } from "./_helpers";

/**
 * 7. COLLABORATION, DRAFTS, SAVED VIEWS & TRANSACTIONAL EVENT HISTORY
 */
export const conversationFollowers = sqliteTable(
  "conversation_followers",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("conv_followers_conv_user_idx").on(
      table.conversationId,
      table.userId
    ),
  ]
);

export const conversationAssignments = sqliteTable(
  "conversation_assignments",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    previousUserId: text("previous_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    assignedUserId: text("assigned_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    previousTeamId: text("previous_team_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    assignedTeamId: text("assigned_team_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    assignedByActorType: text("assigned_by_actor_type").notNull(), // 'user' | 'workflow' | 'system'
    assignedByUserId: text("assigned_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("conv_assignments_org_conv_idx").on(
      table.organizationId,
      table.conversationId,
      table.createdAt
    ),
  ]
);

/**
 * Immutable historical event stream for every conversation change.
 * Powers historical reporting, SLA calculation, activity timeline, and workflow triggers.
 */
export const conversationEvents = sqliteTable(
  "conversation_events",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    mailboxId: text("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    eventType: text("event_type").notNull(),
    eventVersion: integer("event_version").default(1).notNull(),
    actorType: text("actor_type").notNull(), // 'user' | 'customer' | 'workflow' | 'sla' | 'system'
    actorId: text("actor_id"),
    payload: text("payload", { mode: "json" })
      .$type<{
        before?: Record<string, unknown>;
        after?: Record<string, unknown>;
        meta?: Record<string, unknown>;
      }>()
      .default({}),
    processedAt: integer("processed_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("conv_events_org_conv_created_idx").on(
      table.organizationId,
      table.conversationId,
      table.createdAt
    ),
    index("conv_events_org_type_created_idx").on(
      table.organizationId,
      table.eventType,
      table.createdAt
    ),
  ]
);

/**
 * Server-side PostgreSQL drafts with optimistic concurrency version lock.
 */
export const conversationDrafts = sqliteTable(
  "conversation_drafts",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    draftType: text("draft_type")
      .default("reply")
      .notNull(), // 'reply' | 'note' | 'forward'
    toEmails: text("to_emails", { mode: "json" }).$type<string[]>().default([]),
    ccEmails: text("cc_emails", { mode: "json" }).$type<string[]>().default([]),
    bccEmails: text("bcc_emails", { mode: "json" }).$type<string[]>().default([]),
    bodyHtml: text("body_html").default("").notNull(),
    attachmentIds: text("attachment_ids", { mode: "json" }).$type<string[]>().default([]),
    version: integer("version").default(1).notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("conv_drafts_conv_user_idx").on(
      table.conversationId,
      table.userId
    ),
    index("conv_drafts_org_user_idx").on(table.organizationId, table.userId),
  ]
);

/**
 * Custom Saved Inbox Views (per agent or shared across team/tenant).
 */
export const savedInboxViews = sqliteTable(
  "saved_inbox_views",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    name: text("name").notNull(),
    icon: text("icon").default("Filter"),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    isShared: integer("is_shared", { mode: "boolean" }).default(false).notNull(),
    filters: text("filters", { mode: "json" })
      .$type<{
        mailboxIds?: string[];
        statuses?: string[];
        priorities?: string[];
        assignedUserIds?: string[];
        assignedTeamIds?: string[];
        tagIds?: string[];
        slaStatuses?: string[];
      }>()
      .notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    ...timestamps,
  },
  (table) => [
    index("saved_inbox_views_org_user_idx").on(
      table.organizationId,
      table.createdByUserId
    ),
  ]
);


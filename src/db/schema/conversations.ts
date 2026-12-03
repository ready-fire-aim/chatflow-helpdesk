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
import { customers } from "./customers";
import {
  idColumn,
  tenantIdColumn,
  timestamps,
  externalMigrationColumns,
} from "./_helpers";

/**
 * 6. CONVERSATIONS, MESSAGES (THREADS), INTERNAL NOTES & ATTACHMENTS
 * Combines Help Scout v2 structure with FreeScout's battle-tested RFC 5322 & Outlook Thread-Index fields.
 */
export const conversations = sqliteTable(
  "conversations",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    /**
     * Sequential per-tenant ticket number (#1001, #1002...)
     */
    number: integer("number").notNull(),
    mailboxId: text("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    customerId: text("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    customerEmail: text("customer_email"),
    assignedUserId: text("assigned_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    assignedTeamId: text("assigned_team_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    status: text("status").default("open").notNull(), // 'open' | 'pending' | 'closed' | 'spam'
    state: text("state").default("published").notNull(), // 'draft' | 'published' | 'deleted'
    priority: text("priority").default("normal").notNull(), // 'low' | 'normal' | 'high' | 'urgent'
    subject: text("subject"), // RFC 5322 max subject length
    preview: text("preview").default("").notNull(),
    /**
     * Scoped by (organization_id, mailbox_id, gmail_thread_id) - NEVER assumed globally unique!
     */
    gmailThreadId: text("gmail_thread_id"),
    ccEmails: text("cc_emails", { mode: "json" }).$type<string[]>().default([]),
    bccEmails: text("bcc_emails", { mode: "json" }).$type<string[]>().default([]),
    customFields: text("custom_fields", { mode: "json" })
      .$type<
        Array<{
          fieldId?: string;
          externalId?: string;
          name: string;
          value: string;
          text?: string;
        }>
      >()
      .default([]),
    threadsCount: integer("threads_count").default(0).notNull(),
    hasAttachments: integer("has_attachments", { mode: "boolean" }).default(false).notNull(),
    isStarred: integer("is_starred", { mode: "boolean" }).default(false).notNull(),
    isReadByAgent: integer("is_read_by_agent", { mode: "boolean" }).default(false).notNull(),
    /**
     * When imported=true (from Help Scout or FreeScout), suppresses outbound emails & workflow triggers.
     */
    imported: integer("imported", { mode: "boolean" }).default(false).notNull(),
    sourceType: text("source_type")
      .default("email")
      .notNull(), // 'email' | 'web' | 'api'
    sourceVia: text("source_via")
      .default("customer")
      .notNull(), // 'customer' | 'user'
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdByCustomerId: text("created_by_customer_id").references(
      () => customers.id,
      { onDelete: "set null" }
    ),
    closedByUserId: text("closed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    firstReplyAt: integer("first_reply_at", { mode: "timestamp_ms" }),
    lastReplyAt: integer("last_reply_at", { mode: "timestamp_ms" }),
    lastReplyFrom: text("last_reply_from"), // 'customer' | 'user'
    lastCustomerReplyAt: integer("last_customer_reply_at", { mode: "timestamp_ms" }),
    lastAgentReplyAt: integer("last_agent_reply_at", { mode: "timestamp_ms" }),
    customerWaitingSince: integer("customer_waiting_since", { mode: "timestamp_ms" }),
    closedAt: integer("closed_at", { mode: "timestamp_ms" }),
    reopenedAt: integer("reopened_at", { mode: "timestamp_ms" }),
    reopenedCount: integer("reopened_count").default(0).notNull(),
    dueAt: integer("due_at", { mode: "timestamp_ms" }),
    ...externalMigrationColumns,
    ...timestamps,
  },
  (table) => [
    uniqueIndex("conversations_org_number_idx").on(
      table.organizationId,
      table.number
    ),
    uniqueIndex("conversations_mailbox_gmail_thread_idx").on(
      table.mailboxId,
      table.gmailThreadId
    ),
    uniqueIndex("conversations_org_external_idx").on(
      table.organizationId,
      table.externalSource,
      table.externalId
    ),
    index("conversations_org_mailbox_status_reply_idx").on(
      table.organizationId,
      table.mailboxId,
      table.state,
      table.status,
      table.lastReplyAt
    ),
    index("conversations_org_assignee_status_idx").on(
      table.organizationId,
      table.assignedUserId,
      table.state,
      table.status,
      table.lastReplyAt
    ),
    index("conversations_org_customer_idx").on(
      table.organizationId,
      table.customerId
    ),
    index("conversations_org_state_status_reply_idx").on(
      table.organizationId,
      table.state,
      table.status,
      table.lastReplyAt
    ),
    index("conversations_org_state_created_idx").on(
      table.organizationId,
      table.state,
      table.createdAt
    ),
  ]
);

/**
 * Messages (Threads) within a Conversation:
 * - customer_reply
 * - agent_reply
 * - internal_note
 * - line_item (activity timeline item)
 */
export const messages = sqliteTable(
  "messages",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    mailboxId: text("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // 'customer_reply' | 'agent_reply' | 'internal_note' | 'line_item'
    subtype: text("subtype"), // 'forward_parent' | 'forward_child' | 'phone'
    state: text("state").default("published").notNull(), // 'draft' | 'pending_send' | 'published' | 'review' | 'hidden'
    statusApplied: text("status_applied"),
    actionType: text("action_type"), // For line_item: 'status_changed', 'assignee_changed', 'merged', etc.
    actionData: text("action_data", { mode: "json" }),
    senderUserId: text("sender_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    senderCustomerId: text("sender_customer_id").references(
      () => customers.id,
      { onDelete: "set null" }
    ),
    fromEmail: text("from_email"),
    fromName: text("from_name"),
    toEmails: text("to_emails", { mode: "json" }).$type<string[]>().default([]),
    ccEmails: text("cc_emails", { mode: "json" }).$type<string[]>().default([]),
    bccEmails: text("bcc_emails", { mode: "json" }).$type<string[]>().default([]),
    bodyHtml: text("body_html"),
    bodyText: text("body_text"),
    bodyOriginal: text("body_original"),
    rawHeaders: text("raw_headers", { mode: "json" }).$type<Record<string, string>>(),
    mentionedUserIds: text("mentioned_user_ids", { mode: "json" }).$type<string[]>().default([]),
    gmailMessageId: text("gmail_message_id"),
    gmailThreadId: text("gmail_thread_id"),
    /**
     * RFC 5322 Message-ID, In-Reply-To, References & MS-OXOMSG Outlook Thread-Index
     */
    rfcMessageId: text("rfc_message_id"),
    inReplyTo: text("in_reply_to"),
    referencesHeader: text("references_header"),
    outlookThreadIndex: text("outlook_thread_index"),
    outlookThreadTopic: text("outlook_thread_topic"),
    hasAttachments: integer("has_attachments", { mode: "boolean" }).default(false).notNull(),
    isFirst: integer("is_first", { mode: "boolean" }).default(false).notNull(),
    savedReplyId: text("saved_reply_id"),
    sendStatus: text("send_status"), // 'queued_undo' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled'
    scheduledAt: integer("scheduled_at", { mode: "timestamp_ms" }),
    sendError: text("send_error"),
    scheduledJobId: text("scheduled_job_id"), // pg-boss job ID for Undo Send / Scheduled Send cancellation
    openedByCustomerAt: integer("opened_by_customer_at", { mode: "timestamp_ms" }),
    editedByUserId: text("edited_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    editedAt: integer("edited_at", { mode: "timestamp_ms" }),
    ...externalMigrationColumns,
    ...timestamps,
  },
  (table) => [
    uniqueIndex("messages_mailbox_gmail_msg_idx").on(
      table.mailboxId,
      table.gmailMessageId
    ),
    index("messages_org_conv_created_idx").on(
      table.organizationId,
      table.conversationId,
      table.createdAt
    ),
    index("messages_rfc_message_id_idx").on(
      table.organizationId,
      table.rfcMessageId
    ),
    index("messages_org_created_type_idx").on(
      table.organizationId,
      table.createdAt,
      table.type
    ),
  ]
);

/**
 * Dedicated Internal Notes table for fast @mention lookups and collaborative sticky notes.
 */
export const internalNotes = sqliteTable(
  "internal_notes",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    messageId: text("message_id").references(() => messages.id, {
      onDelete: "cascade",
    }),
    authorUserId: text("author_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bodyHtml: text("body_html").notNull(),
    bodyText: text("body_text"),
    mentionedUserIds: text("mentioned_user_ids", { mode: "json" }).$type<string[]>().default([]),
    isPinned: integer("is_pinned", { mode: "boolean" }).default(false).notNull(),
    ...timestamps,
  },
  (table) => [
    index("internal_notes_org_conv_idx").on(
      table.organizationId,
      table.conversationId
    ),
  ]
);

export const attachments = sqliteTable(
  "attachments",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    messageId: text("message_id").references(() => messages.id, {
      onDelete: "cascade",
    }),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    /**
     * Tenant-isolated object storage key: tenants/{organization_id}/attachments/{uuid}/{fileName}
     */
    storageKey: text("storage_key").notNull(),
    gmailAttachmentId: text("gmail_attachment_id"),
    contentId: text("content_id"), // For inline cid: images
    isInline: integer("is_inline", { mode: "boolean" }).default(false).notNull(),
    isPublic: integer("is_public", { mode: "boolean" }).default(false).notNull(),
    uploadedByUserId: text("uploaded_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("attachments_org_conv_idx").on(
      table.organizationId,
      table.conversationId
    ),
    index("attachments_message_idx").on(table.messageId),
  ]
);


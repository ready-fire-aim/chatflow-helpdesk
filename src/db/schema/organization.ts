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
import {
  idColumn,
  tenantIdColumn,
  timestamps,
  externalMigrationColumns,
} from "./_helpers";

/**
 * 8. ORGANIZATION METADATA: TAGS, CUSTOM FIELDS & SAVED REPLIES
 */
export const tags = sqliteTable(
  "tags",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    color: text("color").default("#64748b").notNull(),
    description: text("description"),
    conversationsCount: integer("conversations_count").default(0).notNull(),
    ...externalMigrationColumns,
    ...timestamps,
  },
  (table) => [
    uniqueIndex("tags_org_slug_idx").on(table.organizationId, table.slug),
    uniqueIndex("tags_org_external_idx").on(
      table.organizationId,
      table.externalSource,
      table.externalId
    ),
  ]
);

export const conversationTags = sqliteTable(
  "conversation_tags",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    tagId: text("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
    addedByUserId: text("added_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("conv_tags_conv_tag_idx").on(table.conversationId, table.tagId),
    index("conv_tags_org_tag_idx").on(table.organizationId, table.tagId),
  ]
);

export const customFields = sqliteTable(
  "custom_fields",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    mailboxId: text("mailbox_id").references(() => mailboxes.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    key: text("key").notNull(),
    fieldType: text("field_type").notNull(), // 'text' | 'dropdown' | 'number' | 'date' | 'checkbox'
    options: text("options", { mode: "json" }).$type<string[]>().default([]),
    isRequired: integer("is_required", { mode: "boolean" }).default(false).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    ...externalMigrationColumns,
    ...timestamps,
  },
  (table) => [
    uniqueIndex("custom_fields_org_key_idx").on(
      table.organizationId,
      table.key
    ),
    uniqueIndex("custom_fields_org_external_idx").on(
      table.organizationId,
      table.externalSource,
      table.externalId
    ),
  ]
);

export const savedReplies = sqliteTable(
  "saved_replies",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    mailboxId: text("mailbox_id").references(() => mailboxes.id, {
      onDelete: "cascade",
    }),
    teamId: text("team_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    subject: text("subject"),
    bodyHtml: text("body_html").notNull(),
    variablesUsed: text("variables_used", { mode: "json" }).$type<string[]>().default([]), // e.g. ['{%customer.first_name%}', '{%agent.name%}']
    usageCount: integer("usage_count").default(0).notNull(),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    isArchived: integer("is_archived", { mode: "boolean" }).default(false).notNull(),
    ...timestamps,
  },
  (table) => [
    index("saved_replies_org_mailbox_idx").on(
      table.organizationId,
      table.mailboxId
    ),
  ]
);

/**
 * Reusable Branded Email Layout Templates (Header, Footer, Logo, Brand Color, Dynamic Variables)
 */
export const emailTemplates = sqliteTable(
  "email_templates",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    name: text("name").notNull(),
    description: text("description"),
    category: text("category").default("layout").notNull(), // 'layout' | 'auto_reply' | 'csat'
    isDefault: integer("is_default", { mode: "boolean" }).default(false).notNull(),
    brandColor: text("brand_color").default("#2563eb").notNull(),
    logoUrl: text("logo_url"),
    headerHtml: text("header_html").default("").notNull(),
    bodyWrapperHtml: text("body_wrapper_html").notNull(),
    footerHtml: text("footer_html").default("").notNull(),
    isActive: integer("is_active", { mode: "boolean" }).default(true).notNull(),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (table) => [
    index("email_templates_org_active_idx").on(
      table.organizationId,
      table.isActive
    ),
  ]
);


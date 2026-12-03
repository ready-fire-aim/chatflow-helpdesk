import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { users } from "./auth";
import {
  idColumn,
  tenantIdColumn,
  timestamps,
  externalMigrationColumns,
} from "./_helpers";

/**
 * 9. KNOWLEDGE BASE (DOCS) & PUBLIC HELP CENTER
 * Supports multiple knowledge bases per tenant, collections, categories, subcategories,
 * review/approval lifecycle, revisions, public/private/internal visibility, and search analytics.
 */
export const knowledgeBases = sqliteTable(
  "knowledge_bases",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    customDomain: text("custom_domain"),
    brandColor: text("brand_color").default("#2563eb"),
    heroTitle: text("hero_title").default(
      "How can we help you today?"
    ),
    heroSubtitle: text("hero_subtitle"),
    contactSupportEnabled: integer("contact_support_enabled", { mode: "boolean" })
      .default(true)
      .notNull(),
    defaultVisibility: text("default_visibility")
      .default("public")
      .notNull(), // 'public' | 'private' | 'internal'
    isActive: integer("is_active", { mode: "boolean" }).default(true).notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("knowledge_bases_org_slug_idx").on(
      table.organizationId,
      table.slug
    ),
  ]
);

export const kbCollections = sqliteTable(
  "kb_collections",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    knowledgeBaseId: text("knowledge_base_id")
      .notNull()
      .references(() => knowledgeBases.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    icon: text("icon").default("BookOpen"),
    sortOrder: integer("sort_order").default(0).notNull(),
    visibility: text("visibility")
      .default("public")
      .notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("kb_collections_kb_slug_idx").on(
      table.knowledgeBaseId,
      table.slug
    ),
  ]
);

export const kbCategories = sqliteTable(
  "kb_categories",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    knowledgeBaseId: text("knowledge_base_id")
      .notNull()
      .references(() => knowledgeBases.id, { onDelete: "cascade" }),
    collectionId: text("collection_id").references(() => kbCollections.id, {
      onDelete: "set null",
    }),
    parentCategoryId: text("parent_category_id"),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    icon: text("icon").default("Folder"),
    sortOrder: integer("sort_order").default(0).notNull(),
    visibility: text("visibility")
      .default("public")
      .notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("kb_categories_kb_slug_idx").on(
      table.knowledgeBaseId,
      table.slug
    ),
  ]
);

export const kbArticles = sqliteTable(
  "kb_articles",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    knowledgeBaseId: text("knowledge_base_id")
      .notNull()
      .references(() => knowledgeBases.id, { onDelete: "cascade" }),
    collectionId: text("collection_id").references(() => kbCollections.id, {
      onDelete: "set null",
    }),
    categoryId: text("category_id").references(() => kbCategories.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    excerpt: text("excerpt"),
    contentHtml: text("content_html").default("").notNull(),
    contentJson: text("content_json", { mode: "json" }),
    /**
     * Article lifecycle: 'draft' | 'in_review' | 'approved' | 'published' | 'scheduled' | 'archived'
     */
    status: text("status").default("draft").notNull(),
    /**
     * Visibility: 'public' | 'private' | 'internal'
     */
    visibility: text("visibility")
      .default("public")
      .notNull(),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
    keywords: text("keywords", { mode: "json" }).$type<string[]>().default([]),
    relatedArticleIds: text("related_article_ids", { mode: "json" })
      .$type<string[]>()
      .default([]),
    authorUserId: text("author_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    lastEditorUserId: text("last_editor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    approvedByUserId: text("approved_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    viewsCount: integer("views_count").default(0).notNull(),
    uniqueVisitorsCount: integer("unique_visitors_count").default(0).notNull(),
    linkedInConversationsCount: integer("linked_in_conversations_count")
      .default(0)
      .notNull(),
    helpfulCount: integer("helpful_count").default(0).notNull(),
    notHelpfulCount: integer("not_helpful_count").default(0).notNull(),
    scheduledPublishAt: integer("scheduled_publish_at", { mode: "timestamp_ms" }),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    ...externalMigrationColumns,
    ...timestamps,
  },
  (table) => [
    uniqueIndex("kb_articles_kb_slug_idx").on(
      table.knowledgeBaseId,
      table.slug
    ),
    index("kb_articles_org_status_vis_idx").on(
      table.organizationId,
      table.status,
      table.visibility
    ),
  ]
);

export const kbArticleRevisions = sqliteTable(
  "kb_article_revisions",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    articleId: text("article_id")
      .notNull()
      .references(() => kbArticles.id, { onDelete: "cascade" }),
    revisionNumber: integer("revision_number").notNull(),
    title: text("title").notNull(),
    contentHtml: text("content_html").notNull(),
    contentJson: text("content_json", { mode: "json" }),
    editorUserId: text("editor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    changeSummary: text("change_summary"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("kb_revisions_article_num_idx").on(
      table.articleId,
      table.revisionNumber
    ),
  ]
);

export const kbAttachments = sqliteTable(
  "kb_attachments",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    articleId: text("article_id")
      .notNull()
      .references(() => kbArticles.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [index("kb_attachments_article_idx").on(table.articleId)]
);

export const kbFeedback = sqliteTable(
  "kb_feedback",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    articleId: text("article_id")
      .notNull()
      .references(() => kbArticles.id, { onDelete: "cascade" }),
    isHelpful: integer("is_helpful", { mode: "boolean" }).notNull(),
    comment: text("comment"),
    visitorHash: text("visitor_hash"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("kb_feedback_org_article_idx").on(
      table.organizationId,
      table.articleId
    ),
  ]
);

export const kbSearchLogs = sqliteTable(
  "kb_search_logs",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    knowledgeBaseId: text("knowledge_base_id")
      .notNull()
      .references(() => knowledgeBases.id, { onDelete: "cascade" }),
    query: text("query").notNull(),
    resultsCount: integer("results_count").default(0).notNull(),
    clickedArticleId: text("clicked_article_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("kb_search_logs_org_results_idx").on(
      table.organizationId,
      table.resultsCount,
      table.createdAt
    ),
  ]
);


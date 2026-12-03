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
 * 5. CUSTOMER MANAGEMENT
 * Multi-tenant customer profiles, multiple email identities, companies, notes, tags & merge logs.
 */
export const customerCompanies = sqliteTable(
  "customer_companies",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    name: text("name").notNull(),
    domain: text("domain"),
    domains: text("domains", { mode: "json" }).$type<string[]>().default([]),
    website: text("website"),
    description: text("description"),
    industry: text("industry"),
    location: text("location"),
    notes: text("notes"),
    ...externalMigrationColumns,
    ...timestamps,
  },
  (table) => [
    index("customer_companies_org_name_idx").on(
      table.organizationId,
      table.name
    ),
    index("customer_companies_org_created_idx").on(
      table.organizationId,
      table.createdAt
    ),
    index("customer_companies_org_domain_idx").on(
      table.organizationId,
      table.domain
    ),
    uniqueIndex("customer_companies_org_external_idx").on(
      table.organizationId,
      table.externalSource,
      table.externalId
    ),
  ]
);

export const customers = sqliteTable(
  "customers",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    firstName: text("first_name"),
    lastName: text("last_name"),
    fullName: text("full_name").notNull(),
    primaryEmail: text("primary_email").notNull(),
    companyId: text("company_id").references(() => customerCompanies.id, {
      onDelete: "set null",
    }),
    companyName: text("company_name"),
    jobTitle: text("job_title"),
    avatarUrl: text("avatar_url"),
    phones: text("phones", { mode: "json" })
      .$type<Array<{ value: string; type?: string }>>()
      .default([]),
    chats: text("chats", { mode: "json" })
      .$type<Array<{ value: string; type?: string }>>()
      .default([]),
    websites: text("websites", { mode: "json" }).$type<string[]>().default([]),
    socialProfiles: text("social_profiles", { mode: "json" })
      .$type<Array<{ network: string; url: string }>>()
      .default([]),
    backgroundNotes: text("background_notes"),
    addressLines: text("address_lines", { mode: "json" }).$type<string[]>().default([]),
    city: text("city"),
    state: text("state"),
    postalCode: text("postal_code"),
    country: text("country"),
    firstContactAt: integer("first_contact_at", { mode: "timestamp_ms" }),
    lastContactAt: integer("last_contact_at", { mode: "timestamp_ms" }),
    totalConversationsCount: integer("total_conversations_count")
      .default(0)
      .notNull(),
    openConversationsCount: integer("open_conversations_count")
      .default(0)
      .notNull(),
    pendingConversationsCount: integer("pending_conversations_count")
      .default(0)
      .notNull(),
    closedConversationsCount: integer("closed_conversations_count")
      .default(0)
      .notNull(),
    ...externalMigrationColumns,
    ...timestamps,
  },
  (table) => [
    uniqueIndex("customers_org_primary_email_idx").on(
      table.organizationId,
      table.primaryEmail
    ),
    uniqueIndex("customers_org_external_idx").on(
      table.organizationId,
      table.externalSource,
      table.externalId
    ),
    index("customers_org_name_idx").on(table.organizationId, table.fullName),
    index("customers_org_last_contact_idx").on(
      table.organizationId,
      table.lastContactAt,
      table.createdAt
    ),
  ]
);

export const customerEmails = sqliteTable(
  "customer_emails",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    customerId: text("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    isPrimary: integer("is_primary", { mode: "boolean" }).default(false).notNull(),
    isVerified: integer("is_verified", { mode: "boolean" }).default(true).notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("customer_emails_org_email_idx").on(
      table.organizationId,
      table.email
    ),
    index("customer_emails_customer_idx").on(table.customerId),
  ]
);

export const customerNotes = sqliteTable(
  "customer_notes",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    customerId: text("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    body: text("body").notNull(),
    ...timestamps,
  },
  (table) => [
    index("customer_notes_org_customer_idx").on(
      table.organizationId,
      table.customerId
    ),
  ]
);

export const customerTags = sqliteTable(
  "customer_tags",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    customerId: text("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    tagId: text("tag_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("customer_tags_customer_tag_idx").on(
      table.customerId,
      table.tagId
    ),
  ]
);

export const customerMergeLogs = sqliteTable(
  "customer_merge_logs",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    targetCustomerId: text("target_customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    mergedCustomerId: text("merged_customer_id").notNull(),
    mergedCustomerSnapshot: text("merged_customer_snapshot", { mode: "json" }).notNull(),
    mergedByUserId: text("merged_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    index("customer_merge_logs_org_target_idx").on(
      table.organizationId,
      table.targetCustomerId
    ),
  ]
);


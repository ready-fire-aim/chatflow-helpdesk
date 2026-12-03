import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
  primaryKey,
} from "drizzle-orm/sqlite-core";

/**
 * 0. MULTI-TENANT ORGANIZATIONS (TENANTS)
 * Every company/workspace using the platform is an independent Organization.
 */
export const organizations = sqliteTable(
  "organizations",
  {
    id: text("id").$defaultFn(() => crypto.randomUUID()).primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    subscriptionId: text("subscription_id"),
    logoUrl: text("logo_url"),
    customDomain: text("custom_domain"),
    status: text("status").default("active").notNull(), // 'active' | 'trial' | 'suspended'
    planTier: text("plan_tier").default("pro").notNull(),
    /**
     * Configurable agent seat limit (starts at 10 per requirements, expandable anytime without code changes)
     */
    maxAgents: integer("max_agents").default(10).notNull(),
    maxMailboxes: integer("max_mailboxes").default(10).notNull(),
    /**
     * Atomic per-tenant ticket counter so each tenant gets sequential #1, #2, #3...
     */
    lastConversationNumber: integer("last_conversation_number")
      .default(1000)
      .notNull(),
    defaultTimezone: text("default_timezone")
      .default("UTC")
      .notNull(),
    settings: text("settings", { mode: "json" }).$type<{
      undoSendTimeoutSeconds?: number;
      maxAttachmentSizeMb?: number;
      allowCustomerAutoReplies?: boolean;
      allowAgentPersonalSignatures?: boolean;
      csatEnabledByDefault?: boolean;
      brandColor?: string;
      sessionTimeoutMinutes?: number;
      idleTimeoutMinutes?: number;
    }>().default({
      undoSendTimeoutSeconds: 15,
      maxAttachmentSizeMb: 25,
      allowCustomerAutoReplies: false,
      allowAgentPersonalSignatures: false,
      csatEnabledByDefault: true,
      brandColor: "#2563eb",
      sessionTimeoutMinutes: 1440, // 24 hours default
      idleTimeoutMinutes: 0, // 0 = disabled unless configured
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("organizations_slug_idx").on(table.slug),
    uniqueIndex("organizations_custom_domain_idx").on(table.customDomain),
    index("organizations_subscription_idx").on(table.subscriptionId),
  ]
);

/**
 * Organization Memberships link a User to one or more Tenants with a specific Role.
 */
export const organizationMemberships = sqliteTable(
  "organization_memberships",
  {
    id: text("id").$defaultFn(() => crypto.randomUUID()).primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    roleId: text("role_id").notNull(),
    status: text("status").default("active").notNull(), // 'active' | 'invited' | 'deactivated'
    jobTitle: text("job_title"),
    maxConcurrentChats: integer("max_concurrent_chats").default(10),
    joinedAt: integer("joined_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("org_memberships_org_user_idx").on(
      table.organizationId,
      table.userId
    ),
    index("org_memberships_user_idx").on(table.userId),
    index("org_memberships_user_org_status_idx").on(
      table.userId,
      table.organizationId,
      table.status
    ),
  ]
);

/**
 * Pending email invitations for agents/team leads to join a Tenant.
 */
export const organizationInvitations = sqliteTable(
  "organization_invitations",
  {
    id: text("id").$defaultFn(() => crypto.randomUUID()).primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    roleId: text("role_id").notNull(),
    teamIds: text("team_ids", { mode: "json" }).$type<string[]>().default([]),
    mailboxIds: text("mailbox_ids", { mode: "json" }).$type<string[]>().default([]),
    token: text("token").notNull(),
    invitedByUserId: text("invited_by_user_id").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .$defaultFn(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("org_invitations_token_idx").on(table.token),
    index("org_invitations_org_email_idx").on(
      table.organizationId,
      table.email
    ),
  ]
);


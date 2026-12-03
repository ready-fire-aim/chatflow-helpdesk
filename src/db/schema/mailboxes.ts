import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { users } from "./auth";
import { teams } from "./team";
import {
  idColumn,
  tenantIdColumn,
  timestamps,
  externalMigrationColumns,
} from "./_helpers";

/**
 * 3. MULTIPLE MAILBOX MANAGEMENT
 * Supports Google Workspace / Gmail, Microsoft 365 / Outlook, Zoho, and IMAP/SMTP
 * accounts per tenant via provider-specific adapters.
 */

export type MailboxProvider =
  | "gmail_oauth"
  | "workspace_delegation"
  | "outlook_oauth"
  | "zoho_oauth"
  | "imap_smtp";

export interface ImapSmtpConfig {
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  username: string;
}
export const mailboxes = sqliteTable(
  "mailboxes",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    purpose: text("purpose"), // e.g., "General support", "Billing inquiries"
    aliases: text("aliases", { mode: "json" }).$type<string[]>().default([]),
    defaultTeamId: text("default_team_id").references(() => teams.id, {
      onDelete: "set null",
    }),
    fromNameMode: text("from_name_mode")
      .default("mailbox")
      .notNull(), // 'mailbox' | 'agent' | 'custom'
    fromNameCustom: text("from_name_custom"),
    defaultReplyStatus: text("default_reply_status")
      .default("pending")
      .notNull(), // 'open' | 'pending' | 'closed' | 'keep_current'
    defaultAssigneeMode: text("default_assignee_mode")
      .default("replying_if_unassigned")
      .notNull(), // 'anyone' | 'replying_if_unassigned' | 'replying_agent'
    autoBcc: text("auto_bcc"),
    signatureHtml: text("signature_html").default(
      '<br><span style="color:#808080;">--<br>{%mailbox.name%}</span>'
    ),
    signaturePrecedence: text("signature_precedence")
      .default("agent_then_mailbox")
      .notNull(),
    autoReplyEnabled: integer("auto_reply_enabled", { mode: "boolean" }).default(false).notNull(),
    autoReplySubject: text("auto_reply_subject"),
    autoReplyBodyHtml: text("auto_reply_body_html"),
    autoReplyOnlyOutsideHours: integer("auto_reply_only_outside_hours", { mode: "boolean" })
      .default(false)
      .notNull(),
    businessHoursId: text("business_hours_id"),
    defaultSlaPolicyId: text("default_sla_policy_id"),
    emailTemplateMode: text("email_template_mode")
      .default("default")
      .notNull(), // 'default' | 'custom' | 'none'
    emailTemplateId: text("email_template_id"),
    csatEnabled: integer("csat_enabled", { mode: "boolean" }).default(true).notNull(),
    csatPlacement: text("csat_placement")
      .default("on_close")
      .notNull(), // 'on_close' | 'in_signature'
    dataRetentionDays: text("data_retention_days").default(
      "forever"
    ),
    isActive: integer("is_active", { mode: "boolean" }).default(true).notNull(),
    ...externalMigrationColumns,
    ...timestamps,
  },
  (table) => [
    uniqueIndex("mailboxes_org_email_idx").on(
      table.organizationId,
      table.email
    ),
    uniqueIndex("mailboxes_org_external_idx").on(
      table.organizationId,
      table.externalSource,
      table.externalId
    ),
    index("mailboxes_org_active_idx").on(table.organizationId, table.isActive),
  ]
);

/**
 * Separate OAuth credentials per mailbox encrypted with AES-256-GCM at rest.
 */
export const mailboxConnections = sqliteTable(
  "mailbox_connections",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    mailboxId: text("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    provider: text("provider")
      .default("gmail_oauth")
      .notNull(), // MailboxProvider
    /** Connected account email for any provider (legacy column name kept for Gmail). */
    googleEmail: text("google_email").notNull(),
    /** Graph userId / Zoho accountId / Zoho DC hint (e.g. zoho.eu). */
    providerAccountId: text("provider_account_id"),
    /** Non-secret IMAP/SMTP host metadata; password lives in encrypted token fields. */
    imapSmtpConfig: text("imap_smtp_config", { mode: "json" }).$type<ImapSmtpConfig | null>(),
    encryptedAccessToken: text("encrypted_access_token"),
    encryptedRefreshToken: text("encrypted_refresh_token"),
    tokenIv: text("token_iv"),
    tokenAuthTag: text("token_auth_tag"),
    scopes: text("scopes", { mode: "json" }).$type<string[]>().default([]),
    tokenExpiresAt: integer("token_expires_at", { mode: "timestamp_ms" }),
    status: text("status").default("connected").notNull(), // 'connected' | 'reauth_required' | 'sync_issue' | 'disconnected'
    connectedByUserId: text("connected_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    lastError: text("last_error"),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("mailbox_connections_mailbox_idx").on(table.mailboxId),
    index("mailbox_connections_org_status_idx").on(
      table.organizationId,
      table.status
    ),
  ]
);

/**
 * Mailbox-level permissions for Agents and Teams.
 */
export const mailboxPermissions = sqliteTable(
  "mailbox_permissions",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    mailboxId: text("mailbox_id")
      .notNull()
      .references(() => mailboxes.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    teamId: text("team_id").references(() => teams.id, { onDelete: "cascade" }),
    canView: integer("can_view", { mode: "boolean" }).default(true).notNull(),
    canReply: integer("can_reply", { mode: "boolean" }).default(true).notNull(),
    canAssign: integer("can_assign", { mode: "boolean" }).default(true).notNull(),
    canManageSettings: integer("can_manage_settings", { mode: "boolean" }).default(false).notNull(),
    isHiddenInSidebar: integer("is_hidden_in_sidebar", { mode: "boolean" }).default(false).notNull(),
    isMuted: integer("is_muted", { mode: "boolean" }).default(false).notNull(),
    ...timestamps,
  },
  (table) => [
    index("mailbox_permissions_org_mailbox_idx").on(
      table.organizationId,
      table.mailboxId
    ),
    index("mailbox_permissions_org_user_idx").on(
      table.organizationId,
      table.userId
    ),
  ]
);


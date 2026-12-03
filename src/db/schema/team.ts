import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
  primaryKey,
} from "drizzle-orm/sqlite-core";
import { organizations } from "./tenants";
import { users } from "./auth";
import {
  idColumn,
  tenantIdColumn,
  timestamps,
  externalMigrationColumns,
} from "./_helpers";

/**
 * 2. TEAMS, ROLES, PERMISSIONS & AGENT SIGNATURES
 * Supports the 5 built-in roles (Admin, Team Lead, Support Agent, KB Editor, Read-Only Analyst)
 * as well as tenant-custom roles.
 */
export const roles = sqliteTable(
  "roles",
  {
    id: idColumn(),
    /**
     * Null for global built-in system roles; populated for tenant-defined custom roles.
     */
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "cascade",
    }),
    slug: text("slug").notNull(), // 'admin' | 'team_lead' | 'agent' | 'kb_editor' | 'analyst'
    name: text("name").notNull(),
    description: text("description"),
    isSystem: integer("is_system", { mode: "boolean" }).default(false).notNull(),
    ...timestamps,
  },
  (table) => [
    index("roles_org_slug_idx").on(table.organizationId, table.slug),
  ]
);

export const permissions = sqliteTable(
  "permissions",
  {
    id: idColumn(),
    code: text("code").notNull(), // e.g., 'mailboxes.manage', 'conversations.reply', 'kb.publish'
    module: text("module").notNull(),
    description: text("description").notNull(),
    ...timestamps,
  },
  (table) => [uniqueIndex("permissions_code_idx").on(table.code)]
);

export const rolePermissions = sqliteTable(
  "role_permissions",
  {
    roleId: text("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permissionId: text("permission_id")
      .notNull()
      .references(() => permissions.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.roleId, table.permissionId] })]
);

export const userPermissions = sqliteTable(
  "user_permissions",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    permissionId: text("permission_id")
      .notNull()
      .references(() => permissions.id, { onDelete: "cascade" }),
    isGranted: integer("is_granted", { mode: "boolean" }).default(true).notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("user_permissions_org_user_perm_idx").on(
      table.organizationId,
      table.userId,
      table.permissionId
    ),
  ]
);

export const teams = sqliteTable(
  "teams",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    name: text("name").notNull(),
    description: text("description"),
    color: text("color").default("#3b82f6"),
    isActive: integer("is_active", { mode: "boolean" }).default(true).notNull(),
    ...externalMigrationColumns,
    ...timestamps,
  },
  (table) => [
    uniqueIndex("teams_org_name_idx").on(table.organizationId, table.name),
    uniqueIndex("teams_org_external_idx").on(
      table.organizationId,
      table.externalSource,
      table.externalId
    ),
  ]
);

export const teamMembers = sqliteTable(
  "team_members",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    isTeamLead: integer("is_team_lead", { mode: "boolean" }).default(false).notNull(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("team_members_team_user_idx").on(table.teamId, table.userId),
    index("team_members_org_user_idx").on(table.organizationId, table.userId),
  ]
);

/**
 * Personal agent signatures (global within tenant or overridden per mailbox).
 */
export const agentSignatures = sqliteTable(
  "agent_signatures",
  {
    id: idColumn(),
    organizationId: tenantIdColumn(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mailboxId: text("mailbox_id"), // Optional mailbox-specific override
    signatureHtml: text("signature_html").notNull(),
    isDefault: integer("is_default", { mode: "boolean" }).default(true).notNull(),
    ...timestamps,
  },
  (table) => [
    index("agent_signatures_org_user_idx").on(
      table.organizationId,
      table.userId
    ),
  ]
);


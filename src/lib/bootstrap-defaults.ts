import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { permissions, rolePermissions, roles } from "@/db/schema";
import { USER_ROLES } from "./constants";

export const CORE_PERMISSIONS = [
  { code: "tenant.manage", module: "tenant", description: "Manage organization settings and agent limits" },
  { code: "users.manage", module: "team", description: "Invite, edit, and deactivate users and teams" },
  { code: "roles.manage", module: "team", description: "Manage roles and permission assignments" },
  { code: "mailboxes.manage", module: "mailboxes", description: "Connect, reauthorize, and configure Gmail mailboxes" },
  { code: "conversations.view", module: "inbox", description: "View conversations in permitted mailboxes" },
  { code: "conversations.reply", module: "inbox", description: "Send customer replies and forward emails" },
  { code: "conversations.note", module: "inbox", description: "Add internal notes and @mentions" },
  { code: "conversations.assign", module: "inbox", description: "Assign and reassign conversations" },
  { code: "conversations.merge", module: "inbox", description: "Merge duplicate conversations" },
  { code: "customers.manage", module: "customers", description: "Edit and merge customer profiles" },
  { code: "kb.edit", module: "knowledge_base", description: "Create and edit knowledge base drafts" },
  { code: "kb.publish", module: "knowledge_base", description: "Approve and publish knowledge base articles" },
  { code: "workflows.manage", module: "automation", description: "Create, edit, and pause automation workflows" },
  { code: "sla.manage", module: "sla", description: "Configure SLA policies and business hours" },
  { code: "reports.view", module: "reports", description: "View analytics dashboards and export CSVs" },
] as const;

export const SYSTEM_ROLES = [
  {
    slug: USER_ROLES.ADMIN,
    name: "Administrator",
    description: "Full platform access across mailboxes, users, workflows, SLAs, KB, and reports.",
    isSystem: true,
  },
  {
    slug: USER_ROLES.TEAM_LEAD,
    name: "Team Lead",
    description: "Access authorized teams/mailboxes, manage team workload, escalations, and team reports.",
    isSystem: true,
  },
  {
    slug: USER_ROLES.AGENT,
    name: "Support Agent",
    description: "Access permitted mailboxes, reply to customers, add notes, and use saved replies/KB.",
    isSystem: true,
  },
  {
    slug: USER_ROLES.KB_EDITOR,
    name: "Knowledge Base Editor",
    description: "Create and edit help articles and collections; submit for review.",
    isSystem: true,
  },
  {
    slug: USER_ROLES.ANALYST,
    name: "Read-Only Analyst",
    description: "View permitted records and historical reports without modifying conversations.",
    isSystem: true,
  },
] as const;

export const DEFAULT_ROLE_PERMISSION_CODES: Record<string, readonly string[]> = {
  [USER_ROLES.ADMIN]: CORE_PERMISSIONS.map((p) => p.code),
  [USER_ROLES.TEAM_LEAD]: [
    "conversations.view",
    "conversations.reply",
    "conversations.note",
    "conversations.assign",
    "conversations.merge",
    "customers.manage",
    "workflows.manage",
    "sla.manage",
    "kb.edit",
    "kb.publish",
    "reports.view",
  ],
  [USER_ROLES.AGENT]: [
    "conversations.view",
    "conversations.reply",
    "conversations.note",
    "conversations.assign",
  ],
  [USER_ROLES.KB_EDITOR]: [
    "conversations.view",
    "kb.edit",
    "kb.publish",
  ],
  [USER_ROLES.ANALYST]: ["conversations.view", "reports.view"],
};

export const ROLE_LABEL_TO_SLUG: Record<string, string> = {
  Administrator: USER_ROLES.ADMIN,
  "Team Lead": USER_ROLES.TEAM_LEAD,
  "Support Agent": USER_ROLES.AGENT,
  "Knowledge Base Editor": USER_ROLES.KB_EDITOR,
  "Read-Only Analyst": USER_ROLES.ANALYST,
  "Read-Only / Analyst": USER_ROLES.ANALYST,
};

export function resolveSystemRoleSlug(roleLabelOrSlug?: string | null): string {
  const value = String(roleLabelOrSlug || "").trim();
  if (!value) return USER_ROLES.AGENT;
  if (ROLE_LABEL_TO_SLUG[value]) return ROLE_LABEL_TO_SLUG[value];
  const validSlugs = new Set<string>(Object.values(USER_ROLES));
  return validSlugs.has(value) ? value : USER_ROLES.AGENT;
}

export const DEFAULT_PLANS = [
  {
    id: "explorer",
    name: "Explorer",
    description: "Ideal for growing teams needing core support channels and collaboration.",
    monthlyPrice: 29,
    yearlyPrice: 24,
    maxOrganizations: 1,
    maxAgentsPerOrg: 10,
    maxMailboxesPerOrg: 1,
    features: [
      "1 Brand / Organization",
      "Up to 10 Support Agents",
      "1 Connected Gmail Mailbox",
      "Unified Shared Inbox",
      "Live Collision Detection",
      "Full API & Webhooks Access",
    ],
    isFeatured: false,
    isActive: true,
    sortOrder: 1,
  },
  {
    id: "hiker",
    name: "Hiker",
    description: "Our most popular tier. Perfect for multi-brand operations and high-volume teams.",
    monthlyPrice: 59,
    yearlyPrice: 49,
    maxOrganizations: 2,
    maxAgentsPerOrg: 10,
    maxMailboxesPerOrg: 1,
    features: [
      "2 Brands / Organizations",
      "Up to 10 Agents per Brand (20 Total)",
      "1 Connected Mailbox per Brand",
      "Live Gmail Bi-Directional Push Sync",
      "Private Internal Team Notes",
      "Collision & Real-Time Presence",
      "Saved Replies & Automated Tagging",
      "Priority Email Support",
    ],
    isFeatured: true,
    isActive: true,
    sortOrder: 2,
  },
  {
    id: "climber",
    name: "Climber",
    description: "Enterprise agility with multi-inbox scoping and advanced platform routing.",
    monthlyPrice: 99,
    yearlyPrice: 79,
    maxOrganizations: 2,
    maxAgentsPerOrg: 10,
    maxMailboxesPerOrg: 2,
    features: [
      "2 Brands / Organizations",
      "Up to 10 Agents per Brand",
      "2 Mailboxes per Brand (4 Total)",
      "Multi-Mailbox Scoped Permissions",
      "Real-time Analytics & SLA Reports",
      "Role-Based Access Control (RBAC)",
      "Automated Workflows & Rules Engine",
      "24/7 Dedicated Support Lead",
    ],
    isFeatured: false,
    isActive: true,
    sortOrder: 3,
  },
];

const globalForDefaults = globalThis as unknown as {
  rbacSeedPromise?: Promise<Record<string, string>>;
  plansSeedPromise?: Promise<void>;
};

/**
 * Ensures all 15 built-in permissions, 5 built-in system roles, and default
 * role_permissions links exist in PostgreSQL without creating any dummy tenant data.
 */
export async function ensureSystemRbacSeeded(): Promise<Record<string, string>> {
  if (!globalForDefaults.rbacSeedPromise) {
    globalForDefaults.rbacSeedPromise = (async () => {
      try {
        await db
          .insert(permissions)
          .values([...CORE_PERMISSIONS])
          .onConflictDoNothing({ target: permissions.code });

        const existingRoles = await db
          .select()
          .from(roles)
          .where(isNull(roles.organizationId));

        const roleIdBySlug: Record<string, string> = {};
        for (const r of existingRoles) {
          if (!roleIdBySlug[r.slug]) {
            roleIdBySlug[r.slug] = r.id;
          }
        }

        for (const roleDef of SYSTEM_ROLES) {
          const existingId = roleIdBySlug[roleDef.slug];
          if (!existingId) {
            const [created] = await db
              .insert(roles)
              .values(roleDef)
              .returning({ id: roles.id, slug: roles.slug });
            roleIdBySlug[created.slug] = created.id;
            continue;
          }

          // Older databases stored this system role as "Read-Only / Analyst".
          // The team dropdown options use "Read-Only Analyst"; a mismatch makes
          // the select fall through to the first option (Administrator).
          const existing = existingRoles.find((r) => r.id === existingId);
          if (existing?.name === "Read-Only / Analyst" && roleDef.name === "Read-Only Analyst") {
            await db
              .update(roles)
              .set({ name: roleDef.name, updatedAt: new Date() })
              .where(eq(roles.id, existingId));
          }
        }

        const [allPerms, existingLinks] = await Promise.all([
          db.select().from(permissions),
          db.select().from(rolePermissions),
        ]);

        const permIdByCode = new Map(allPerms.map((p) => [p.code, p.id]));
        const roleIdsWithAnyPerms = new Set(existingLinks.map((rp) => rp.roleId));

        for (const roleDef of SYSTEM_ROLES) {
          const roleId = roleIdBySlug[roleDef.slug];
          if (!roleId || roleIdsWithAnyPerms.has(roleId)) continue;

          const codes =
            DEFAULT_ROLE_PERMISSION_CODES[roleDef.slug] || ["conversations.view"];
          const rows = codes
            .map((code) => permIdByCode.get(code))
            .filter((permId): permId is string => Boolean(permId))
            .map((permissionId) => ({ roleId, permissionId }));

          if (rows.length > 0) {
            await db.insert(rolePermissions).values(rows).onConflictDoNothing();
          }
        }

        // Guarantee Administrator retains full access if newly added permissions weren't linked yet
        const adminRoleId = roleIdBySlug[USER_ROLES.ADMIN];
        if (adminRoleId) {
          const adminLinks = new Set(
            existingLinks
              .filter((rp) => rp.roleId === adminRoleId)
              .map((rp) => rp.permissionId)
          );
          const missingAdminRows = allPerms
            .filter((p) => !adminLinks.has(p.id))
            .map((p) => ({ roleId: adminRoleId, permissionId: p.id }));
          if (missingAdminRows.length > 0) {
            await db
              .insert(rolePermissions)
              .values(missingAdminRows)
              .onConflictDoNothing();
          }
        }

        return roleIdBySlug;
      } catch (err) {
        globalForDefaults.rbacSeedPromise = undefined;
        throw err;
      }
    })();
  }

  return globalForDefaults.rbacSeedPromise;
}

/**
 * No-op in Self-Hosted Cloudflare Edition (no SaaS subscription plans).
 */
export async function ensurePlanConfigurationsSeeded(): Promise<void> {
  return;
}

/**
 * Resolves a system role record by slug, seeding built-in roles on demand if missing.
 */
export async function getOrSeedRoleBySlug(slug: string) {
  await ensureSystemRbacSeeded();
  const [roleRecord] = await db
    .select()
    .from(roles)
    .where(and(eq(roles.slug, slug), isNull(roles.organizationId)))
    .limit(1);
  return roleRecord;
}

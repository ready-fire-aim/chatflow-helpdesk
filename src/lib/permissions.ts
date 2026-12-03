import { cache } from "react";
import { and, eq, inArray, or } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  organizationMemberships,
  roles,
  permissions,
  rolePermissions,
  userPermissions,
  mailboxPermissions,
  teamMembers,
} from "@/db/schema";
import { USER_ROLES, type SystemRoleSlug } from "./constants";
import {
  getServerCached,
  invalidateServerCachePrefix,
  setServerCached,
} from "./server-ttl-cache";

export type MailboxAction = "view" | "reply" | "assign" | "manage";
export type KbAction = "view" | "edit" | "publish";

const RBAC_CACHE_TTL_MS = 20_000;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function invalidateRbacCache(
  organizationId: string,
  userId?: string
): void {
  if (!organizationId) {
    invalidateServerCachePrefix("rbac:");
    return;
  }
  invalidateServerCachePrefix(
    userId ? `rbac:${organizationId}:${userId}:` : `rbac:${organizationId}:`
  );
}

/**
 * Checks if a user has permission to perform an action on a specific mailbox.
 * Administrators always have full bypass permissions across all mailboxes.
 */
export const canUserAccessMailbox = cache(async function canUserAccessMailbox(
  userId: string,
  organizationId: string,
  mailboxId: string,
  action: MailboxAction = "view"
): Promise<boolean> {
  if (!UUID_REGEX.test(userId) || !UUID_REGEX.test(organizationId)) {
    return false;
  }

  const cacheKey = `rbac:${organizationId}:${userId}:mb:${mailboxId}:${action}`;
  const cached = getServerCached<boolean>(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const db = getTenantDb(organizationId);

  // 1. Fetch membership role and team memberships in parallel
  const [[membership], userTeams] = await Promise.all([
    db
      .select({
        roleSlug: roles.slug,
      })
      .from(organizationMemberships)
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId)
        )
      )
      .limit(1),
    db
      .select({ teamId: teamMembers.teamId })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.organizationId, organizationId),
          eq(teamMembers.userId, userId)
        )
      ),
  ]);

  if (membership?.roleSlug === USER_ROLES.ADMIN) {
    setServerCached(cacheKey, true, RBAC_CACHE_TTL_MS);
    return true;
  }

  const teamIds = userTeams.map((t) => t.teamId).filter(Boolean);

  // 2. Check direct user permission or team permission
  const permissionsQuery = await db
    .select()
    .from(mailboxPermissions)
    .where(
      and(
        eq(mailboxPermissions.organizationId, organizationId),
        eq(mailboxPermissions.mailboxId, mailboxId),
        or(
          eq(mailboxPermissions.userId, userId),
          teamIds.length > 0
            ? or(...teamIds.map((tId) => eq(mailboxPermissions.teamId, tId)))
            : undefined
        )
      )
    );

  let allowed = false;
  for (const perm of permissionsQuery) {
    if (action === "view" && perm.canView) {
      allowed = true;
      break;
    }
    if (action === "reply" && perm.canReply) {
      allowed = true;
      break;
    }
    if (action === "assign" && perm.canAssign) {
      allowed = true;
      break;
    }
    if (action === "manage" && perm.canManageSettings) {
      allowed = true;
      break;
    }
  }

  setServerCached(cacheKey, allowed, RBAC_CACHE_TTL_MS);
  return allowed;
});

/**
 * Returns the list of mailbox IDs a user is authorized to view.
 * Returns `null` if the user is an Administrator (meaning ALL mailboxes are permitted).
 */
export async function getUserPermittedMailboxIds(
  userId: string,
  organizationId: string
): Promise<string[] | null> {
  if (!UUID_REGEX.test(userId) || !UUID_REGEX.test(organizationId)) {
    return [];
  }

  const cacheKey = `rbac:${organizationId}:${userId}:permittedMailboxes`;
  const cached = getServerCached<string[] | null>(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const db = getTenantDb(organizationId);

  const [[membership], userTeams] = await Promise.all([
    db
      .select({
        roleSlug: roles.slug,
      })
      .from(organizationMemberships)
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId)
        )
      )
      .limit(1),
    db
      .select({ teamId: teamMembers.teamId })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.organizationId, organizationId),
          eq(teamMembers.userId, userId)
        )
      ),
  ]);

  if (membership?.roleSlug === USER_ROLES.ADMIN) {
    setServerCached(cacheKey, null, RBAC_CACHE_TTL_MS);
    return null; // All mailboxes permitted
  }

  const teamIds = userTeams.map((t) => t.teamId).filter(Boolean);

  const perms = await db
    .select({ mailboxId: mailboxPermissions.mailboxId })
    .from(mailboxPermissions)
    .where(
      and(
        eq(mailboxPermissions.organizationId, organizationId),
        eq(mailboxPermissions.canView, true),
        or(
          eq(mailboxPermissions.userId, userId),
          teamIds.length > 0
            ? or(...teamIds.map((tId) => eq(mailboxPermissions.teamId, tId)))
            : undefined
        )
      )
    );

  const ids = perms.map((p) => p.mailboxId);
  setServerCached(cacheKey, ids, RBAC_CACHE_TTL_MS);
  return ids;
}

/**
 * Checks if a user has permission to view, edit, or publish Knowledge Base content
 * within the active organization.
 */
export const canUserManageKb = cache(async function canUserManageKb(
  userId: string,
  organizationId: string,
  action: KbAction = "view"
): Promise<boolean> {
  if (!UUID_REGEX.test(userId) || !UUID_REGEX.test(organizationId)) {
    return false;
  }

  const db = getTenantDb(organizationId);

  const [membership] = await db
    .select({
      roleId: roles.id,
      roleSlug: roles.slug,
    })
    .from(organizationMemberships)
    .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
    .where(
      and(
        eq(organizationMemberships.organizationId, organizationId),
        eq(organizationMemberships.userId, userId)
      )
    )
    .limit(1);

  if (!membership) {
    return false;
  }

  // Administrators have full KB view/edit/publish rights
  if (membership.roleSlug === USER_ROLES.ADMIN) {
    return true;
  }

  if (action === "view") {
    return true;
  }

  const requiredCode = action === "publish" ? "kb.publish" : "kb.edit";

  // Check explicit user permission override first
  const [userPerm] = await db
    .select({ isGranted: userPermissions.isGranted })
    .from(userPermissions)
    .innerJoin(permissions, eq(userPermissions.permissionId, permissions.id))
    .where(
      and(
        eq(userPermissions.organizationId, organizationId),
        eq(userPermissions.userId, userId),
        eq(permissions.code, requiredCode)
      )
    )
    .limit(1);

  if (userPerm !== undefined) {
    return userPerm.isGranted;
  }

  // Check role-level permission mapping
  const [rolePerm] = await db
    .select({ permissionId: rolePermissions.permissionId })
    .from(rolePermissions)
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    .where(
      and(
        eq(rolePermissions.roleId, membership.roleId),
        eq(permissions.code, requiredCode)
      )
    )
    .limit(1);

  if (rolePerm) {
    return true;
  }

  // Strict deny-by-default: no hardcoded role fallbacks
  return false;
});

/**
 * Checks if a user has a specific permission code in an organization.
 * 1. Administrator role has full bypass (returns true).
 * 2. Explicit user override in `user_permissions` takes highest priority.
 * 3. Role-level mapping in `role_permissions` join `permissions`.
 * 4. Built-in system role defaults.
 */
export const hasPermission = cache(async function hasPermission(
  userId: string,
  organizationId: string,
  permissionCode: string
): Promise<boolean> {
  if (!UUID_REGEX.test(userId) || !UUID_REGEX.test(organizationId)) {
    return false;
  }

  const db = getTenantDb(organizationId);

  // 1. Fetch user membership & role
  const [membership] = await db
    .select({
      roleId: roles.id,
      roleSlug: roles.slug,
    })
    .from(organizationMemberships)
    .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
    .where(
      and(
        eq(organizationMemberships.organizationId, organizationId),
        eq(organizationMemberships.userId, userId)
      )
    )
    .limit(1);

  if (!membership) {
    return false;
  }

  // Administrators have full bypass across all permissions
  if (membership.roleSlug === USER_ROLES.ADMIN) {
    return true;
  }

const PERMISSION_ALIASES: Record<string, string[]> = {
  "team.manage": ["team.manage", "users.manage"],
  "users.manage": ["users.manage", "team.manage"],
  "organization.manage": ["organization.manage", "tenant.manage"],
  "tenant.manage": ["tenant.manage", "organization.manage"],
};

function expandPermissionAliases(code: string): string[] {
  return PERMISSION_ALIASES[code] || [code];
}

  // 2. Check explicit user-level override (user_permissions)
  const codesToCheck = expandPermissionAliases(permissionCode);

  const [userOverride] = await db
    .select({ isGranted: userPermissions.isGranted })
    .from(userPermissions)
    .innerJoin(permissions, eq(userPermissions.permissionId, permissions.id))
    .where(
      and(
        eq(userPermissions.organizationId, organizationId),
        eq(userPermissions.userId, userId),
        inArray(permissions.code, codesToCheck)
      )
    )
    .limit(1);

  if (userOverride !== undefined) {
    return userOverride.isGranted;
  }

  // 3. Check role-level permission mapping (role_permissions)
  const [rolePerm] = await db
    .select({ id: rolePermissions.permissionId })
    .from(rolePermissions)
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    .where(
      and(
        eq(rolePermissions.roleId, membership.roleId),
        inArray(permissions.code, codesToCheck)
      )
    )
    .limit(1);

  if (rolePerm) {
    return true;
  }

  // 4. Strict deny-by-default: only permissions explicitly granted in user_permissions
  //    or role_permissions are allowed.
  return false;
});

/**
 * Returns a comprehensive summary of effective permissions and role for a user.
 */
export async function getUserEffectivePermissions(
  userId: string,
  organizationId: string
) {
  if (!UUID_REGEX.test(userId) || !UUID_REGEX.test(organizationId)) {
    return {
      roleSlug: USER_ROLES.AGENT,
      roleName: "Support Agent",
      isAdmin: false,
      canManageTeam: false,
      canManageMailboxes: false,
      canManageOrganizations: false,
      canManageRoles: false,
      canManageWorkflows: false,
      canManageKb: false,
      canPublishKb: false,
      canViewReports: false,
      canManageCustomers: false,
      canManageSla: false,
      permissions: {} as Record<string, boolean>,
    };
  }

  const cacheKey = `rbac:${organizationId}:${userId}:effective`;
  const cachedEffective = getServerCached<{
    roleSlug: SystemRoleSlug;
    roleName: string;
    isAdmin: boolean;
    canManageTeam: boolean;
    canManageMailboxes: boolean;
    canManageOrganizations: boolean;
    canManageRoles: boolean;
    canManageWorkflows: boolean;
    canManageKb: boolean;
    canPublishKb: boolean;
    canViewReports: boolean;
    canManageCustomers: boolean;
    canManageSla: boolean;
    permissions: Record<string, boolean>;
  }>(cacheKey);
  if (cachedEffective) {
    return cachedEffective;
  }

  const db = getTenantDb(organizationId);

  const [membership] = await db
    .select({
      roleId: roles.id,
      roleSlug: roles.slug,
      roleName: roles.name,
    })
    .from(organizationMemberships)
    .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
    .where(
      and(
        eq(organizationMemberships.organizationId, organizationId),
        eq(organizationMemberships.userId, userId)
      )
    )
    .limit(1);

  const roleSlug = (membership?.roleSlug as SystemRoleSlug) || USER_ROLES.AGENT;
  const roleName = membership?.roleName || "Support Agent";
  const isAdmin = roleSlug === USER_ROLES.ADMIN;

  // Batched fetch: 2 queries total instead of 30+ individual permission queries
  let overrideMap = new Map<string, boolean>();
  let roleSet = new Set<string>();

  if (!isAdmin && membership?.roleId) {
    const [userOverrides, rolePerms] = await Promise.all([
      db
        .select({
          code: permissions.code,
          isGranted: userPermissions.isGranted,
        })
        .from(userPermissions)
        .innerJoin(permissions, eq(userPermissions.permissionId, permissions.id))
        .where(
          and(
            eq(userPermissions.organizationId, organizationId),
            eq(userPermissions.userId, userId)
          )
        ),
      db
        .select({ code: permissions.code })
        .from(rolePermissions)
        .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
        .where(eq(rolePermissions.roleId, membership.roleId)),
    ]);

    for (const uo of userOverrides) {
      overrideMap.set(uo.code, uo.isGranted);
    }
    for (const rp of rolePerms) {
      roleSet.add(rp.code);
    }
  }

  const check = (code: string, alias?: string): boolean => {
    if (isAdmin) return true;
    if (!membership) return false;
    if (overrideMap.has(code)) return Boolean(overrideMap.get(code));
    if (alias && overrideMap.has(alias)) return Boolean(overrideMap.get(alias));
    if (roleSet.has(code)) return true;
    if (alias && roleSet.has(alias)) return true;
    return false;
  };

  const canManageTeam = check("team.manage", "users.manage");
  const canManageMailboxes = check("mailboxes.manage");
  const canManageOrganizations = check("organization.manage", "tenant.manage");
  const canManageRoles = check("roles.manage");
  const canManageWorkflows = check("workflows.manage");
  const canManageKb = check("kb.edit");
  const canPublishKb = check("kb.publish");
  const canViewReports = check("reports.view");
  const canViewConversations = check("conversations.view");
  const canReplyConversations = check("conversations.reply");
  const canAssignConversations = check("conversations.assign");
  const canNote = check("conversations.note");
  const canMerge = check("conversations.merge");
  const canManageCustomers = check("customers.manage");
  const canManageSla = check("sla.manage");

  const result = {
    roleSlug,
    roleName,
    isAdmin,
    canManageTeam,
    canManageMailboxes,
    canManageOrganizations,
    canManageRoles,
    canManageWorkflows,
    canManageKb,
    canPublishKb,
    canViewReports,
    canManageCustomers,
    canManageSla,
    permissions: {
      "team.manage": canManageTeam,
      "users.manage": canManageTeam,
      "mailboxes.manage": canManageMailboxes,
      "organization.manage": canManageOrganizations,
      "tenant.manage": canManageOrganizations,
      "roles.manage": canManageRoles,
      "workflows.manage": canManageWorkflows,
      "kb.edit": canManageKb,
      "kb.publish": canPublishKb,
      "reports.view": canViewReports,
      "conversations.view": canViewConversations,
      "conversations.reply": canReplyConversations,
      "conversations.assign": canAssignConversations,
      "conversations.note": canNote,
      "conversations.merge": canMerge,
      "customers.manage": canManageCustomers,
      "sla.manage": canManageSla,
    },
  };
  setServerCached(cacheKey, result, RBAC_CACHE_TTL_MS);
  return result;
}




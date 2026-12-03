import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import {
  mailboxes,
  mailboxPermissions,
  notificationPreferences,
  organizationMemberships,
  permissions,
  rolePermissions,
  roles,
  teamMembers,
  teams,
  userPermissions,
  users,
} from "@/db/schema";
import {
  getServerSession,
  invalidateAuthSessionCache,
  revokeUserSessions,
} from "@/lib/auth-session";
import { hasPermission, invalidateRbacCache } from "@/lib/permissions";
import { recordAuditLog } from "@/lib/audit";
import { USER_ROLES } from "@/lib/constants";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const { id: targetUserId } = await params;
    const db = getTenantDb(orgId);

    // Permission check: only Admins or users with team.manage can inspect team member configs
    const isAdmin =
      session.role?.toLowerCase() === "administrator" ||
      session.roleSlug === USER_ROLES.ADMIN;
    const canManageTeam =
      isAdmin || (await hasPermission(session.userId, orgId, "team.manage"));

    if (!canManageTeam) {
      return NextResponse.json(
        { error: "Forbidden: team.manage permission required." },
        { status: 403 }
      );
    }

    // 1. Fetch member details
    const [membership] = await db
      .select({
        membershipId: organizationMemberships.id,
        userId: users.id,
        name: users.name,
        email: users.email,
        jobTitle: organizationMemberships.jobTitle,
        roleId: roles.id,
        roleSlug: roles.slug,
        roleName: roles.name,
        status: organizationMemberships.status,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.userId, targetUserId)
        )
      )
      .limit(1);

    if (!membership) {
      return NextResponse.json(
        { error: "Team member not found in this organization." },
        { status: 404 }
      );
    }

    // 2. Fetch all organization roles for role selection along with their granted permissions
    const rawRoles = await db
      .select({
        id: roles.id,
        slug: roles.slug,
        name: roles.name,
        description: roles.description,
      })
      .from(roles);

    const rolePermRows = await db
      .select({
        roleId: rolePermissions.roleId,
        code: permissions.code,
      })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id));

    const allRoles = rawRoles.map((r) => ({
      ...r,
      permissionCodes: rolePermRows
        .filter((rp) => rp.roleId === r.id)
        .map((rp) => rp.code),
    }));

    // 3. Fetch user's assigned teams
    const userTeams = await db
      .select({ teamId: teamMembers.teamId })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.organizationId, orgId),
          eq(teamMembers.userId, targetUserId)
        )
      );

    const assignedTeamIds = userTeams.map((t) => t.teamId);

    // 4. Fetch all organization mailboxes and the user's specific permissions on each
    const orgMailboxes = await db
      .select({
        id: mailboxes.id,
        name: mailboxes.name,
        email: mailboxes.email,
        isActive: mailboxes.isActive,
      })
      .from(mailboxes)
      .where(eq(mailboxes.organizationId, orgId));

    const existingMailboxPerms = await db
      .select()
      .from(mailboxPermissions)
      .where(
        and(
          eq(mailboxPermissions.organizationId, orgId),
          eq(mailboxPermissions.userId, targetUserId)
        )
      );

    const mailboxPermissionsList = orgMailboxes.map((mb) => {
      const perm = existingMailboxPerms.find((p) => p.mailboxId === mb.id);
      return {
        mailboxId: mb.id,
        name: mb.name,
        email: mb.email,
        status: mb.isActive ? "active" : "disabled",
        canView: perm ? Boolean(perm.canView) : false,
        canReply: perm ? Boolean(perm.canReply) : false,
        canAssign: perm ? Boolean(perm.canAssign) : false,
        canManageSettings: perm ? Boolean(perm.canManageSettings) : false,
      };
    });

    // 5. Fetch custom user-level permission overrides
    const overrides = await db
      .select({
        permissionCode: permissions.code,
        module: permissions.module,
        description: permissions.description,
        isGranted: userPermissions.isGranted,
      })
      .from(userPermissions)
      .innerJoin(permissions, eq(userPermissions.permissionId, permissions.id))
      .where(
        and(
          eq(userPermissions.organizationId, orgId),
          eq(userPermissions.userId, targetUserId)
        )
      );

    // 6. Fetch notification preferences (email notifications enabled flag)
    const [existingPrefs] = await db
      .select({
        eventPreferences: notificationPreferences.eventPreferences,
      })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.organizationId, orgId),
          eq(notificationPreferences.userId, targetUserId)
        )
      )
      .limit(1);

    const emailNotificationsEnabled = Boolean(
      existingPrefs?.eventPreferences?.new_conversation?.email ||
      existingPrefs?.eventPreferences?.customer_reply?.email
    );

    return NextResponse.json({
      member: membership,
      availableRoles: allRoles,
      assignedTeamIds,
      mailboxPermissions: mailboxPermissionsList,
      userOverrides: overrides,
      emailNotificationsEnabled,
    });
  } catch (error) {
    console.error("[Team Member GET] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load team member.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const { id: targetUserId } = await params;
    const db = getTenantDb(orgId);

    // Permission check
    const isAdmin =
      session.role?.toLowerCase() === "administrator" ||
      session.roleSlug === USER_ROLES.ADMIN;
    const canManageTeam =
      isAdmin || (await hasPermission(session.userId, orgId, "team.manage"));

    if (!canManageTeam) {
      return NextResponse.json(
        { error: "Forbidden: team.manage permission required." },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));

    // Optional action: Force Sign Out (revokes active DB sessions + pushes instant SSE logout)
    if (body.forceLogout === true) {
      await revokeUserSessions(targetUserId, orgId);

      invalidateRbacCache(orgId, targetUserId);
    invalidateAuthSessionCache(targetUserId);

    await recordAuditLog({
        organizationId: orgId,
        actorUserId: session.userId,
        action: "team.member.force_logout",
        entityType: "user",
        entityId: targetUserId,
      });

      return NextResponse.json({
        ok: true,
        message: "All active sessions for this user have been signed out.",
      });
    }

    // 1. Update User basic info (name)
    if (typeof body.name === "string" && body.name.trim().length > 0) {
      await db
        .update(users)
        .set({ name: body.name.trim() })
        .where(eq(users.id, targetUserId));
    }

    // 2. Update Membership (roleId and jobTitle)
    const membershipUpdates: Partial<{ roleId: string; jobTitle: string }> = {};
    if (body.roleId) {
      membershipUpdates.roleId = body.roleId;
    }
    if (body.jobTitle !== undefined) {
      membershipUpdates.jobTitle = String(body.jobTitle || "").trim();
    }

    if (Object.keys(membershipUpdates).length > 0) {
      await db
        .update(organizationMemberships)
        .set(membershipUpdates)
        .where(
          and(
            eq(organizationMemberships.organizationId, orgId),
            eq(organizationMemberships.userId, targetUserId)
          )
        );
    }

    // 3. Update Team Assignments (team_members)
    if (Array.isArray(body.teamIds)) {
      // Remove current team memberships for this user
      await db
        .delete(teamMembers)
        .where(
          and(
            eq(teamMembers.organizationId, orgId),
            eq(teamMembers.userId, targetUserId)
          )
        );

      // Insert new memberships
      if (body.teamIds.length > 0) {
        for (const tId of body.teamIds) {
          if (tId) {
            await db.insert(teamMembers).values({
              organizationId: orgId,
              teamId: tId,
              userId: targetUserId,
              isTeamLead: false,
            });
          }
        }
      }
    }

    // 4. Update Mailbox Permissions (mailbox_permissions)
    if (Array.isArray(body.mailboxPermissions)) {
      for (const mbPerm of body.mailboxPermissions) {
        if (!mbPerm.mailboxId) continue;

        const [existing] = await db
          .select({ id: mailboxPermissions.id })
          .from(mailboxPermissions)
          .where(
            and(
              eq(mailboxPermissions.organizationId, orgId),
              eq(mailboxPermissions.mailboxId, mbPerm.mailboxId),
              eq(mailboxPermissions.userId, targetUserId)
            )
          )
          .limit(1);

        if (existing) {
          await db
            .update(mailboxPermissions)
            .set({
              canView: Boolean(mbPerm.canView),
              canReply: Boolean(mbPerm.canReply),
              canAssign: Boolean(mbPerm.canAssign),
              canManageSettings: Boolean(mbPerm.canManageSettings),
            })
            .where(eq(mailboxPermissions.id, existing.id));
        } else {
          await db.insert(mailboxPermissions).values({
            organizationId: orgId,
            mailboxId: mbPerm.mailboxId,
            userId: targetUserId,
            canView: Boolean(mbPerm.canView),
            canReply: Boolean(mbPerm.canReply),
            canAssign: Boolean(mbPerm.canAssign),
            canManageSettings: Boolean(mbPerm.canManageSettings),
          });
        }
      }
    }

    // 5. Update User-level Permission Overrides (user_permissions)
    if (Array.isArray(body.userOverrides)) {
      for (const override of body.userOverrides) {
        if (!override.permissionCode) continue;

        const [permRecord] = await db
          .select({ id: permissions.id })
          .from(permissions)
          .where(eq(permissions.code, override.permissionCode))
          .limit(1);

        if (!permRecord) continue;

        const [existingOverride] = await db
          .select({ id: userPermissions.id })
          .from(userPermissions)
          .where(
            and(
              eq(userPermissions.organizationId, orgId),
              eq(userPermissions.userId, targetUserId),
              eq(userPermissions.permissionId, permRecord.id)
            )
          )
          .limit(1);

        if (override.isGranted === null || override.isGranted === "inherit") {
          if (existingOverride) {
            await db
              .delete(userPermissions)
              .where(eq(userPermissions.id, existingOverride.id));
          }
        } else if (existingOverride) {
          await db
            .update(userPermissions)
            .set({
              isGranted: Boolean(override.isGranted),
            })
            .where(eq(userPermissions.id, existingOverride.id));
        } else {
          await db.insert(userPermissions).values({
            organizationId: orgId,
            userId: targetUserId,
            permissionId: permRecord.id,
            isGranted: Boolean(override.isGranted),
          });
        }
      }
    }

    // 6. Update Email Notification Settings for this member
    if (typeof body.emailNotificationsEnabled === "boolean") {
      const emailEnabled = body.emailNotificationsEnabled;
      const [existingPref] = await db
        .select({ id: notificationPreferences.id })
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.organizationId, orgId),
            eq(notificationPreferences.userId, targetUserId)
          )
        )
        .limit(1);

      const updatedEvents = {
        new_conversation: { inApp: true, email: emailEnabled },
        assigned: { inApp: true, email: emailEnabled },
        mentioned: { inApp: true, email: emailEnabled },
        customer_reply: { inApp: true, email: emailEnabled },
        sla_warning: { inApp: true, email: emailEnabled },
        sla_breach: { inApp: true, email: emailEnabled },
        mailbox_error: { inApp: true, email: emailEnabled },
      };

      if (existingPref) {
        await db
          .update(notificationPreferences)
          .set({
            eventPreferences: updatedEvents,
            updatedAt: new Date(),
          })
          .where(eq(notificationPreferences.id, existingPref.id));
      } else {
        await db.insert(notificationPreferences).values({
          organizationId: orgId,
          userId: targetUserId,
          eventPreferences: updatedEvents,
          quietHoursEnabled: false,
        });
      }
    }

    invalidateRbacCache(orgId, targetUserId);
    invalidateAuthSessionCache(targetUserId);

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: "team.member.updated",
      entityType: "organization_membership",
      entityId: targetUserId,
      metadata: {
        roleId: body.roleId,
        teamIdsCount: body.teamIds?.length,
        mailboxPermsCount: body.mailboxPermissions?.length,
      },
    });

    return NextResponse.json({
      ok: true,
      message: "Team member updated successfully.",
    });
  } catch (error) {
    console.error("[Team Member PATCH] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update team member.",
      },
      { status: 500 }
    );
  }
}


import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  mailboxPermissions,
  organizationMemberships,
  roles,
  teams,
  users,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserAccessMailbox, invalidateRbacCache } from "@/lib/permissions";
import { recordAuditLog } from "@/lib/audit";

const DEFAULT_ORG_ID = "11111111-1111-4111-8111-111111111111";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: mailboxId } = await context.params;
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgId = session.organizationId;
    const actorId = session.userId;
    const db = getTenantDb(orgId);

    const canView = await canUserAccessMailbox(actorId, orgId, mailboxId, "view");
    if (!canView && session?.role !== "admin") {
      return NextResponse.json(
        { error: "You do not have permission to view this mailbox's permissions." },
        { status: 403 }
      );
    }

    // Get all organization members
    const members = await db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        roleName: roles.name,
        roleSlug: roles.slug,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .where(eq(organizationMemberships.organizationId, orgId));

    // Get all organization teams
    const orgTeams = await db
      .select({
        teamId: teams.id,
        name: teams.name,
        description: teams.description,
      })
      .from(teams)
      .where(eq(teams.organizationId, orgId));

    // Get existing mailbox permissions
    const existingPerms = await db
      .select()
      .from(mailboxPermissions)
      .where(
        and(
          eq(mailboxPermissions.organizationId, orgId),
          eq(mailboxPermissions.mailboxId, mailboxId)
        )
      );

    const userPermMap = new Map(
      existingPerms.filter((p) => p.userId).map((p) => [p.userId!, p])
    );
    const teamPermMap = new Map(
      existingPerms.filter((p) => p.teamId).map((p) => [p.teamId!, p])
    );

    const result = members.map((m) => {
      const p = userPermMap.get(m.userId);
      const isAdmin = m.roleSlug === "admin";
      return {
        userId: m.userId,
        name: m.name,
        email: m.email,
        roleName: m.roleName,
        isAdmin,
        canView: isAdmin || Boolean(p?.canView),
        canReply: isAdmin || Boolean(p?.canReply),
        canAssign: isAdmin || Boolean(p?.canAssign),
        canManageSettings: isAdmin || Boolean(p?.canManageSettings),
      };
    });

    const teamResult = orgTeams.map((t) => {
      const p = teamPermMap.get(t.teamId);
      return {
        teamId: t.teamId,
        name: t.name,
        description: t.description || "",
        canView: Boolean(p?.canView),
        canReply: Boolean(p?.canReply),
        canAssign: Boolean(p?.canAssign),
        canManageSettings: Boolean(p?.canManageSettings),
      };
    });

    return NextResponse.json({
      permissions: result,
      teamPermissions: teamResult,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to fetch mailbox permissions",
      },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: mailboxId } = await context.params;
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgId = session.organizationId;
    const actorId = session.userId;
    const db = getTenantDb(orgId);

    const canManage = await canUserAccessMailbox(actorId, orgId, mailboxId, "manage");
    if (!canManage && session?.role !== "admin") {
      return NextResponse.json(
        { error: "You do not have permission to manage mailbox permissions." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const permissionsList = (body.permissions || []) as Array<{
      userId: string;
      canView: boolean;
      canReply: boolean;
      canAssign: boolean;
      canManageSettings: boolean;
    }>;
    const teamPermissionsList = (body.teamPermissions || []) as Array<{
      teamId: string;
      canView: boolean;
      canReply: boolean;
      canAssign: boolean;
      canManageSettings: boolean;
    }>;

    for (const item of permissionsList) {
      if (!item.userId) continue;
      const [existing] = await db
        .select()
        .from(mailboxPermissions)
        .where(
          and(
            eq(mailboxPermissions.organizationId, orgId),
            eq(mailboxPermissions.mailboxId, mailboxId),
            eq(mailboxPermissions.userId, item.userId)
          )
        )
        .limit(1);

      if (existing) {
        await db
          .update(mailboxPermissions)
          .set({
            canView: Boolean(item.canView),
            canReply: Boolean(item.canReply),
            canAssign: Boolean(item.canAssign),
            canManageSettings: Boolean(item.canManageSettings),
            updatedAt: new Date(),
          })
          .where(eq(mailboxPermissions.id, existing.id));
      } else {
        await db.insert(mailboxPermissions).values({
          organizationId: orgId,
          mailboxId,
          userId: item.userId,
          canView: Boolean(item.canView),
          canReply: Boolean(item.canReply),
          canAssign: Boolean(item.canAssign),
          canManageSettings: Boolean(item.canManageSettings),
        });
      }
    }

    for (const tItem of teamPermissionsList) {
      if (!tItem.teamId) continue;
      const [existingTeamPerm] = await db
        .select()
        .from(mailboxPermissions)
        .where(
          and(
            eq(mailboxPermissions.organizationId, orgId),
            eq(mailboxPermissions.mailboxId, mailboxId),
            eq(mailboxPermissions.teamId, tItem.teamId)
          )
        )
        .limit(1);

      if (existingTeamPerm) {
        await db
          .update(mailboxPermissions)
          .set({
            canView: Boolean(tItem.canView),
            canReply: Boolean(tItem.canReply),
            canAssign: Boolean(tItem.canAssign),
            canManageSettings: Boolean(tItem.canManageSettings),
            updatedAt: new Date(),
          })
          .where(eq(mailboxPermissions.id, existingTeamPerm.id));
      } else {
        await db.insert(mailboxPermissions).values({
          organizationId: orgId,
          mailboxId,
          teamId: tItem.teamId,
          canView: Boolean(tItem.canView),
          canReply: Boolean(tItem.canReply),
          canAssign: Boolean(tItem.canAssign),
          canManageSettings: Boolean(tItem.canManageSettings),
        });
      }
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: actorId,
      action: "mailbox.permissions_updated",
      entityType: "mailbox",
      entityId: mailboxId,
      metadata: {
        updatedCount: permissionsList.length,
        updatedTeamsCount: teamPermissionsList.length,
      },
    });

    invalidateRbacCache(orgId);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update mailbox permissions",
      },
      { status: 500 }
    );
  }
}


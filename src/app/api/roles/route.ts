import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { permissions, rolePermissions, roles } from "@/db/schema";
import { getServerSession, invalidateAuthSessionCache } from "@/lib/auth-session";
import { hasPermission, invalidateRbacCache } from "@/lib/permissions";
import { recordAuditLog } from "@/lib/audit";
import { ensureSystemRbacSeeded } from "@/lib/bootstrap-defaults";
import { USER_ROLES } from "@/lib/constants";

const DEFAULT_ORG_ID = "11111111-1111-4111-8111-111111111111";

export async function GET() {
  try {
    const session = await getServerSession();
    const orgId = session?.organizationId || DEFAULT_ORG_ID;

    await ensureSystemRbacSeeded();

    const [availableRoles, allPermissions, allRolePerms] = await Promise.all([
      db
        .select()
        .from(roles)
        .where(or(isNull(roles.organizationId), eq(roles.organizationId, orgId))),
      db.select().from(permissions),
      db.select().from(rolePermissions),
    ]);

    const enrichedRoles = availableRoles.map((r) => {
      const grantedPermIds = new Set(
        allRolePerms
          .filter((rp) => rp.roleId === r.id)
          .map((rp) => rp.permissionId)
      );
      const grantedCodes = allPermissions
        .filter((p) => grantedPermIds.has(p.id))
        .map((p) => p.code);

      return {
        id: r.id,
        slug: r.slug,
        name: r.name,
        description: r.description,
        isSystem: r.isSystem,
        organizationId: r.organizationId,
        permissionCodes: grantedCodes,
      };
    });

    return NextResponse.json({
      roles: enrichedRoles,
      permissions: allPermissions,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load roles and permissions.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgId = session?.organizationId || DEFAULT_ORG_ID;
    const actorUserId = session?.userId;

    const isAdmin =
      session.role?.toLowerCase() === "administrator" ||
      session.roleSlug === USER_ROLES.ADMIN;
    const canManageRoles =
      isAdmin || (await hasPermission(actorUserId, orgId, "roles.manage"));
    if (!canManageRoles) {
      return NextResponse.json(
        { error: "Forbidden: roles.manage permission or Administrator role required." },
        { status: 403 }
      );
    }
    const body = await request.json();

    // Action 1: Toggle a permission on a role
    if (body.action === "toggle_permission") {
      const roleId = String(body.roleId || "");
      const permissionCode = String(body.permissionCode || "");
      const granted = Boolean(body.granted);

      const [perm] = await db
        .select()
        .from(permissions)
        .where(eq(permissions.code, permissionCode))
        .limit(1);

      if (!perm || !roleId) {
        return NextResponse.json(
          { error: "Valid roleId and permissionCode are required." },
          { status: 400 }
        );
      }

      if (granted) {
        await db
          .insert(rolePermissions)
          .values({ roleId, permissionId: perm.id })
          .onConflictDoNothing();
      } else {
        await db
          .delete(rolePermissions)
          .where(
            and(
              eq(rolePermissions.roleId, roleId),
              eq(rolePermissions.permissionId, perm.id)
            )
          );
      }

      invalidateRbacCache(orgId);
      invalidateAuthSessionCache();

      await recordAuditLog({
        organizationId: orgId,
        actorUserId,
        action: "role.permission_updated",
        entityType: "role",
        entityId: roleId,
        metadata: { permissionCode, granted },
      });

      return NextResponse.json({ ok: true });
    }

    // Action 2: Create a custom tenant role
    const name = String(body.name || "").trim();
    const description = String(body.description || "").trim();
    if (!name) {
      return NextResponse.json(
        { error: "Role name is required." },
        { status: 400 }
      );
    }

    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "") || "custom_role";

    const [createdRole] = await db
      .insert(roles)
      .values({
        organizationId: orgId,
        slug,
        name,
        description: description || "Custom organization role",
        isSystem: false,
      })
      .returning();

    if (Array.isArray(body.permissionCodes) && body.permissionCodes.length > 0) {
      const allPerms = await db.select().from(permissions);
      for (const code of body.permissionCodes) {
        const match = allPerms.find((p) => p.code === code);
        if (match) {
          await db
            .insert(rolePermissions)
            .values({ roleId: createdRole.id, permissionId: match.id })
            .onConflictDoNothing();
        }
      }
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId,
      action: "role.created",
      entityType: "role",
      entityId: createdRole.id,
      metadata: { name: createdRole.name, slug: createdRole.slug },
    });

    return NextResponse.json({ ok: true, role: createdRole }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to update roles.",
      },
      { status: 500 }
    );
  }
}


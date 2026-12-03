import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  organizationMemberships,
  organizations,
  roles,
  users,
} from "@/db/schema";
import { getServerSession, setSessionCookie } from "@/lib/auth-session";
import { recordAuditLog } from "@/lib/audit";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const targetOrgId = String(body.organizationId || "");
    if (!targetOrgId) {
      return NextResponse.json(
        { error: "organizationId is required." },
        { status: 400 }
      );
    }

    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, targetOrgId))
      .limit(1);

    if (!org) {
      return NextResponse.json(
        { error: "Organization not found." },
        { status: 404 }
      );
    }

    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }
    let resolvedRole = session.role || "Administrator";

    const [userRecord] = await db
      .select({
        id: users.id,
        isSuperAdmin: users.isSuperAdmin,
      })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1);

    const [membership] = await db
      .select({
        status: organizationMemberships.status,
        roleName: roles.name,
        roleSlug: roles.slug,
      })
      .from(organizationMemberships)
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, org.id),
          eq(organizationMemberships.userId, session.userId)
        )
      )
      .limit(1);

    if (userRecord && !userRecord.isSuperAdmin) {
      if (!membership || membership.status !== "active") {
        return NextResponse.json(
          {
            error:
              "You do not have an active membership in the requested organization.",
          },
          { status: 403 }
        );
      }
    }

    if (membership?.roleName) {
      resolvedRole = membership.roleName;
    }

    await db
      .update(users)
      .set({ activeOrganizationId: org.id, updatedAt: new Date() })
      .where(eq(users.id, session.userId));

    const token = await setSessionCookie({
      userId: session.userId,
      email: session.email,
      name: session.name,
      organizationId: org.id,
      organizationName: org.name,
      organizationSlug: org.slug,
      role: resolvedRole,
      roleSlug: membership?.roleSlug || session.roleSlug,
      isSuperAdmin: Boolean(userRecord?.isSuperAdmin),
    });

    await recordAuditLog({
      organizationId: org.id,
      actorUserId: session?.userId || null,
      action: "organization.switched",
      entityType: "organization",
      entityId: org.id,
      metadata: {
        organizationName: org.name,
        slug: org.slug,
      },
    });

    return NextResponse.json({
      ok: true,
      token,
      organization: {
        id: org.id,
        name: org.name,
        slug: org.slug,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to switch organization.",
      },
      { status: 500 }
    );
  }
}


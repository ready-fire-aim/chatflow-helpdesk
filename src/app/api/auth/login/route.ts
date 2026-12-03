import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  organizations,
  organizationMemberships,
  roles,
  users,
} from "@/db/schema";
import { setSessionCookie, verifyPassword } from "@/lib/auth-session";
import { recordAuditLog } from "@/lib/audit";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const email = String(body.email || "")
      .trim()
      .toLowerCase();
    const password = String(body.password || "");

    if (!email || !password) {
      return NextResponse.json(
        { error: "Please enter both email and password." },
        { status: 400 }
      );
    }

    const [userRecord] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    const localPasswordOk = Boolean(
      userRecord?.passwordHash &&
        verifyPassword(password, userRecord.passwordHash)
    );

    if (!userRecord || !localPasswordOk) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    if (!userRecord.isActive) {
      return NextResponse.json(
        { error: "Your account has been deactivated by an administrator." },
        { status: 403 }
      );
    }

    // Resolve active organization memberships only (deactivated memberships are blocked)
    const memberships = await db
      .select({
        organizationId: organizationMemberships.organizationId,
        roleId: organizationMemberships.roleId,
        orgName: organizations.name,
        orgSlug: organizations.slug,
        roleName: roles.name,
        roleSlug: roles.slug,
      })
      .from(organizationMemberships)
      .innerJoin(
        organizations,
        eq(organizationMemberships.organizationId, organizations.id)
      )
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .where(
        and(
          eq(organizationMemberships.userId, userRecord.id),
          eq(organizationMemberships.status, "active")
        )
      );

    if (memberships.length === 0) {
      if (userRecord.isSuperAdmin) {
        const token = await setSessionCookie({
          userId: userRecord.id,
          email: userRecord.email,
          name: userRecord.name,
          organizationId: "",
          organizationName: "Platform Operations",
          organizationSlug: "",
          role: "Super Admin",
          roleSlug: "super_admin",
          isSuperAdmin: true,
        });

        return NextResponse.json({
          ok: true,
          token,
          redirectUrl: "/onboarding/workspace",
          user: {
            id: userRecord.id,
            name: userRecord.name,
            email: userRecord.email,
            isSuperAdmin: true,
          },
        });
      }

      const token = await setSessionCookie({
        userId: userRecord.id,
        email: userRecord.email,
        name: userRecord.name,
        organizationId: "",
        organizationName: "Pending Onboarding",
        organizationSlug: "",
        role: "Customer",
        roleSlug: "customer",
        isSuperAdmin: false,
      });

      return NextResponse.json({
        ok: true,
        token,
        redirectUrl: "/onboarding/workspace",
        user: {
          id: userRecord.id,
          name: userRecord.name,
          email: userRecord.email,
          isSuperAdmin: false,
        },
      });
    }

    const activeMembership =
      memberships.find(
        (m) => m.organizationId === userRecord.activeOrganizationId
      ) || memberships[0];

    // Block login into suspended workspaces
    const [activeOrg] = await db
      .select({ status: organizations.status })
      .from(organizations)
      .where(eq(organizations.id, activeMembership.organizationId))
      .limit(1);

    if (activeOrg?.status === "suspended") {
      return NextResponse.json(
        {
          error:
            "This workspace is suspended. Please contact your administrator or restore your subscription.",
        },
        { status: 403 }
      );
    }

    await db
      .update(users)
      .set({
        activeOrganizationId: activeMembership.organizationId,
        lastSeenAt: new Date(),
      })
      .where(eq(users.id, userRecord.id));

    await recordAuditLog({
      organizationId: activeMembership.organizationId,
      actorUserId: userRecord.id,
      action: "auth.user_signed_in",
      entityType: "user",
      entityId: userRecord.id,
      metadata: {
        email: userRecord.email,
        role: activeMembership.roleName,
        via: "local",
      },
    });

    const token = await setSessionCookie({
      userId: userRecord.id,
      email: userRecord.email,
      name: userRecord.name,
      organizationId: activeMembership.organizationId,
      organizationName: activeMembership.orgName,
      organizationSlug: activeMembership.orgSlug,
      role: activeMembership.roleName,
      roleSlug: activeMembership.roleSlug,
      isSuperAdmin: userRecord.isSuperAdmin,
    });

    return NextResponse.json({
      ok: true,
      token,
      redirectUrl: "/inbox",
      user: {
        id: userRecord.id,
        name: userRecord.name,
        email: userRecord.email,
        role: activeMembership.roleName,
        isSuperAdmin: userRecord.isSuperAdmin,
      },
      organization: {
        id: activeMembership.organizationId,
        name: activeMembership.orgName,
        slug: activeMembership.orgSlug,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to sign in.",
      },
      { status: 500 }
    );
  }
}

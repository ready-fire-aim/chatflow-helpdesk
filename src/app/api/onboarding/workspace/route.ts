import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, provisionTenantSchema, withTenantDb } from "@/db";
import {
  organizations,
  organizationMemberships,
  roles,
  teams,
  users,
} from "@/db/schema";
import { getServerSession, setSessionCookie } from "@/lib/auth-session";
import { ensureSystemRbacSeeded } from "@/lib/bootstrap-defaults";
import { USER_ROLES } from "@/lib/constants";

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const body = await request.json();
    const orgName = String(body.name || "").trim();
    const rawSlug = String(body.slug || orgName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const timezone = String(body.timezone || "UTC").trim();

    if (!orgName) {
      return NextResponse.json(
        { error: "Workspace brand name is required." },
        { status: 400 }
      );
    }

    // 1. Ensure slug uniqueness
    let slug = rawSlug || "workspace";
    const existingSlug = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, slug))
      .limit(1);

    if (existingSlug.length > 0) {
      slug = `${slug}-${Math.floor(100 + Math.random() * 900)}`;
    }

    // 2. Ensure all built-in system roles & permissions exist, then resolve Administrator role
    const seededRoleIds = await ensureSystemRbacSeeded();
    const adminRoleId = seededRoleIds[USER_ROLES.ADMIN];
    if (!adminRoleId) {
      throw new Error("Administrator role could not be initialized.");
    }

    // 3. Create Organization (self-hosted edition: unlimited agents & mailboxes)
    const [newOrg] = await db
      .insert(organizations)
      .values({
        name: orgName,
        slug,
        planTier: "self_hosted",
        maxAgents: 9999,
        maxMailboxes: 9999,
        defaultTimezone: timezone,
        lastConversationNumber: 1000,
        status: "active",
      })
      .returning();

    // 6. Provision dedicated PostgreSQL tenant schema
    await provisionTenantSchema(newOrg.id);

    // 7. Seed default support team in tenant schema
    await withTenantDb(newOrg.id, async (tenantDb) => {
      await tenantDb.insert(teams).values({
        organizationId: newOrg.id,
        name: "General Support",
        description: "Default support team",
        color: "#2563eb",
      });
    });

    // 8. Create Organization Membership for owner
    await db.insert(organizationMemberships).values({
      organizationId: newOrg.id,
      userId: session.userId,
      roleId: adminRoleId,
      status: "active",
    });

    // 9. Update user's active organization
    await db
      .update(users)
      .set({
        activeOrganizationId: newOrg.id,
        timezone,
        updatedAt: new Date(),
      })
      .where(eq(users.id, session.userId));

    // 10. Update session cookie
    await setSessionCookie({
      userId: session.userId,
      email: session.email,
      name: session.name,
      organizationId: newOrg.id,
      organizationName: newOrg.name,
      organizationSlug: newOrg.slug,
      role: "Administrator",
      roleSlug: USER_ROLES.ADMIN,
      isSuperAdmin: session.isSuperAdmin,
    });

    return NextResponse.json({
      success: true,
      redirectUrl: "/inbox",
      organization: {
        id: newOrg.id,
        name: newOrg.name,
        slug: newOrg.slug,
      },
    });
  } catch (err: unknown) {
    console.error("Workspace creation error:", err);
    return NextResponse.json(
      { error: "Failed to initialize workspace." },
      { status: 500 }
    );
  }
}

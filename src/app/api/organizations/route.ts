import { NextRequest, NextResponse } from "next/server";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import {
  closeTenantPool,
  db,
  deprovisionTenantSchema,
  getTenantDb,
  provisionTenantSchema,
  withTenantDb,
} from "@/db";
import {
  mailboxes,
  organizationInvitations,
  organizationMemberships,
  organizations,
  roles,
  users,
} from "@/db/schema";
import { getServerSession, setSessionCookie } from "@/lib/auth-session";
import { recordAuditLog } from "@/lib/audit";
import { USER_ROLES } from "@/lib/constants";

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session?.organizationId) {
      return NextResponse.json({
        activeOrganizationId: null,
        organizations: [],
      });
    }
    const activeOrgId = session.organizationId;

    let allOrgs = await db.select().from(organizations);
    let isSuperAdminUser = false;
    const adminOrgIds = new Set<string>();

    if (session?.userId) {
      const [[userRecord], memberships] = await Promise.all([
        db
          .select({
            id: users.id,
            isSuperAdmin: users.isSuperAdmin,
          })
          .from(users)
          .where(eq(users.id, session.userId))
          .limit(1),
        db
          .select({
            organizationId: organizationMemberships.organizationId,
            roleSlug: roles.slug,
          })
          .from(organizationMemberships)
          .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
          .where(
            and(
              eq(organizationMemberships.userId, session.userId),
              eq(organizationMemberships.status, "active")
            )
          ),
      ]);

      isSuperAdminUser = Boolean(userRecord?.isSuperAdmin);

      for (const m of memberships) {
        if (m.roleSlug === USER_ROLES.ADMIN) {
          adminOrgIds.add(m.organizationId);
        }
      }

      if (userRecord && !isSuperAdminUser) {
        const memberOrgIds = memberships.map((m) => m.organizationId);
        if (memberOrgIds.length === 0) {
          allOrgs = [];
        } else {
          allOrgs = await db
            .select()
            .from(organizations)
            .where(inArray(organizations.id, memberOrgIds));
        }
      }
    }

    const enriched = await Promise.all(
      allOrgs.map(async (org) => {
        const isOrgAdmin = isSuperAdminUser || adminOrgIds.has(org.id);

        if (!isOrgAdmin) {
          return {
            id: org.id,
            name: org.name,
            slug: org.slug,
            planTier: org.planTier,
            defaultTimezone: org.defaultTimezone,
            isCurrent: org.id === activeOrgId,
            isAdmin: false,
          };
        }

        const [[memberCountRow], [inviteCountRow]] = await Promise.all([
          db
            .select({ value: count() })
            .from(organizationMemberships)
            .where(eq(organizationMemberships.organizationId, org.id)),
          db
            .select({ value: count() })
            .from(organizationInvitations)
            .where(
              and(
                eq(organizationInvitations.organizationId, org.id),
                isNull(organizationInvitations.acceptedAt)
              )
            ),
        ]);

        let mailboxCount = 0;
        try {
          const tenantDb = getTenantDb(org.id);
          const [mailboxCountRow] = await tenantDb
            .select({ value: count() })
            .from(mailboxes)
            .where(eq(mailboxes.organizationId, org.id));
          mailboxCount = Number(mailboxCountRow?.value || 0);
        } catch {
          mailboxCount = 0;
        }

        return {
          id: org.id,
          name: org.name,
          slug: org.slug,
          planTier: org.planTier,
          maxAgents: org.maxAgents,
          activeAgentsCount: Number(memberCountRow?.value || 0),
          pendingInvitesCount: Number(inviteCountRow?.value || 0),
          maxMailboxes: org.maxMailboxes,
          connectedMailboxesCount: mailboxCount,
          defaultTimezone: org.defaultTimezone,
          sessionTimeoutMinutes: org.settings?.sessionTimeoutMinutes ?? 1440,
          idleTimeoutMinutes: org.settings?.idleTimeoutMinutes ?? 0,
          allowAgentPersonalSignatures: Boolean(
            org.settings?.allowAgentPersonalSignatures
          ),
          isCurrent: org.id === activeOrgId,
          isAdmin: true,
        };
      })
    );

    return NextResponse.json({
      activeOrganizationId: activeOrgId,
      organizations: enriched,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load organizations.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const isAdmin =
      session.role?.toLowerCase() === "administrator" ||
      session.roleSlug === USER_ROLES.ADMIN;
    if (!isAdmin) {
      return NextResponse.json(
        { error: "Forbidden: Only Administrators can update organization settings." },
        { status: 403 }
      );
    }

    const body = await request.json();

    const organizationId = String(
      body.organizationId || session?.organizationId || ""
    );
    if (!organizationId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }
    const name = body.name ? String(body.name).trim() : undefined;
    const defaultTimezone = body.defaultTimezone
      ? String(body.defaultTimezone).trim()
      : undefined;
    const maxAgents =
      body.maxAgents !== undefined ? Number(body.maxAgents) : undefined;
    const maxMailboxes =
      body.maxMailboxes !== undefined ? Number(body.maxMailboxes) : undefined;

    if (maxAgents !== undefined && (isNaN(maxAgents) || maxAgents < 1)) {
      return NextResponse.json(
        { error: "Max agents must be at least 1." },
        { status: 400 }
      );
    }

    const updateValues: Partial<typeof organizations.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (name) updateValues.name = name;
    if (defaultTimezone) updateValues.defaultTimezone = defaultTimezone;

    // Only Super Admins can manually override maxAgents and maxMailboxes
    if (session.isSuperAdmin) {
      if (maxAgents !== undefined) updateValues.maxAgents = maxAgents;
      if (maxMailboxes !== undefined) updateValues.maxMailboxes = maxMailboxes;
    }

    if (
      body.sessionTimeoutMinutes !== undefined ||
      body.idleTimeoutMinutes !== undefined ||
      body.allowAgentPersonalSignatures !== undefined
    ) {
      const [existingOrg] = await db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      const currentSettings = existingOrg?.settings || {};
      updateValues.settings = {
        ...currentSettings,
        ...(body.sessionTimeoutMinutes !== undefined
          ? {
              sessionTimeoutMinutes: Math.max(
                5,
                Math.min(20160, Number(body.sessionTimeoutMinutes))
              ),
            }
          : {}),
        ...(body.idleTimeoutMinutes !== undefined
          ? {
              idleTimeoutMinutes: Math.max(
                0,
                Math.min(1440, Number(body.idleTimeoutMinutes))
              ),
            }
          : {}),
        ...(body.allowAgentPersonalSignatures !== undefined
          ? {
              allowAgentPersonalSignatures: Boolean(
                body.allowAgentPersonalSignatures
              ),
            }
          : {}),
      };
    }

    const [updated] = await db
      .update(organizations)
      .set(updateValues)
      .where(eq(organizations.id, organizationId))
      .returning();

    if (!updated) {
      return NextResponse.json(
        { error: "Organization not found." },
        { status: 404 }
      );
    }

    await recordAuditLog({
      organizationId: updated.id,
      actorUserId: session?.userId || null,
      action: "organization.settings_updated",
      entityType: "organization",
      entityId: updated.id,
      metadata: {
        name: updated.name,
        maxAgents: updated.maxAgents,
        maxMailboxes: updated.maxMailboxes,
        defaultTimezone: updated.defaultTimezone,
      },
    });

    if (session && session.organizationId === updated.id) {
      await setSessionCookie({
        ...session,
        organizationName: updated.name,
        organizationSlug: updated.slug,
      });
    }

    return NextResponse.json({
      ok: true,
      organization: updated,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update organization settings.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const isAdmin =
      session.role?.toLowerCase() === "administrator" ||
      session.roleSlug === USER_ROLES.ADMIN;
    if (!isAdmin) {
      return NextResponse.json(
        { error: "Forbidden: Only Administrators can create organizations." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const name = String(body.name || "").trim();
    if (!name) {
      return NextResponse.json(
        { error: "Organization name is required." },
        { status: 400 }
      );
    }

    let slug = (body.slug || name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    if (!slug) slug = "workspace";

    // Ensure unique slug
    const existing = await db
      .select()
      .from(organizations)
      .where(eq(organizations.slug, slug))
      .limit(1);
    if (existing.length > 0) {
      slug = `${slug}-${Math.floor(100 + Math.random() * 900)}`;
    }

    let [adminRole] = await db
      .select()
      .from(roles)
      .where(eq(roles.slug, USER_ROLES.ADMIN))
      .limit(1);

    if (!adminRole) {
      [adminRole] = await db
        .insert(roles)
        .values({
          slug: USER_ROLES.ADMIN,
          name: "Administrator",
          description: "Full platform access",
          isSystem: true,
        })
        .returning();
    }

    const [newOrg] = await db
      .insert(organizations)
      .values({
        name,
        slug,
        planTier: "self_hosted",
        maxAgents: 9999,
        maxMailboxes: 9999,
        defaultTimezone: body.defaultTimezone || "UTC",
      })
      .returning();

    // 1. Provision dedicated PostgreSQL schema for new tenant
    await provisionTenantSchema(newOrg.id);

    // 2. Provision default mailbox & support team inside new tenant's schema
    await withTenantDb(newOrg.id, async (tenantDb) => {
      const [defaultTeam] = await tenantDb
        .insert(mailboxes)
        .values({
          organizationId: newOrg.id,
          name: "General Support",
          email: `support@${newOrg.slug}.local`,
          purpose: "Primary customer inquiries",
        })
        .onConflictDoNothing()
        .returning();
    });

    if (adminRole) {
      await db.insert(organizationMemberships).values({
        organizationId: newOrg.id,
        userId: session.userId,
        roleId: adminRole.id,
      });
    }

    await recordAuditLog({
      organizationId: newOrg.id,
      actorUserId: session.userId,
      action: "organization.created",
      entityType: "organization",
      entityId: newOrg.id,
      metadata: { name: newOrg.name, slug: newOrg.slug },
    });

    return NextResponse.json(
      { ok: true, organization: newOrg },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create organization.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const targetOrgId = String(
      request.nextUrl.searchParams.get("organizationId") ||
        body.organizationId ||
        ""
    ).trim();

    if (!targetOrgId) {
      return NextResponse.json(
        { error: "organizationId is required." },
        { status: 400 }
      );
    }

    // 1. Verify target organization exists & at least 1 other org remains
    const allOrgs = await db.select().from(organizations);
    const targetOrg = allOrgs.find((o) => o.id === targetOrgId);
    if (!targetOrg) {
      return NextResponse.json(
        { error: "Organization not found." },
        { status: 404 }
      );
    }

    if (allOrgs.length <= 1) {
      return NextResponse.json(
        { error: "Cannot delete the last remaining organization." },
        { status: 400 }
      );
    }

    // 2. Verify caller is an Administrator in targetOrgId (or SuperAdmin)
    const [callerUser] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        isSuperAdmin: users.isSuperAdmin,
      })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1);

    const [callerMembership] = await db
      .select({ roleSlug: roles.slug })
      .from(organizationMemberships)
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, targetOrgId),
          eq(organizationMemberships.userId, session.userId),
          eq(organizationMemberships.status, "active")
        )
      )
      .limit(1);

    const isAuthorizedAdmin =
      Boolean(callerUser?.isSuperAdmin) ||
      callerMembership?.roleSlug === USER_ROLES.ADMIN;

    if (!isAuthorizedAdmin) {
      return NextResponse.json(
        { error: "Forbidden: Only Administrators of this organization can delete it." },
        { status: 403 }
      );
    }

    // 3. Close any open tenant DB connection pool & drop the isolated PostgreSQL schema
    await closeTenantPool(targetOrgId);
    await deprovisionTenantSchema(targetOrgId);

    // 4. Delete organization from public.organizations (cascades memberships, invitations, audit logs)
    await db.delete(organizations).where(eq(organizations.id, targetOrgId));

    // 5. If the user deleted their currently active workspace, seamlessly switch them to a remaining org
    let switchedToOrganizationId: string | null = null;
    if (session.organizationId === targetOrgId) {
      const remainingMemberships = await db
        .select({
          organizationId: organizations.id,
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
            eq(organizationMemberships.userId, session.userId),
            eq(organizationMemberships.status, "active")
          )
        )
        .limit(1);

      const fallbackOrg =
        remainingMemberships[0] ||
        (() => {
          const other = allOrgs.find((o) => o.id !== targetOrgId);
          return other
            ? {
                organizationId: other.id,
                orgName: other.name,
                orgSlug: other.slug,
                roleName: "Administrator",
                roleSlug: USER_ROLES.ADMIN,
              }
            : null;
        })();

      if (fallbackOrg) {
        switchedToOrganizationId = fallbackOrg.organizationId;
        await db
          .update(users)
          .set({ activeOrganizationId: fallbackOrg.organizationId })
          .where(eq(users.id, session.userId));

        await setSessionCookie({
          userId: session.userId,
          email: callerUser?.email || session.email,
          name: callerUser?.name || session.name,
          organizationId: fallbackOrg.organizationId,
          organizationName: fallbackOrg.orgName,
          organizationSlug: fallbackOrg.orgSlug,
          role: fallbackOrg.roleName,
          roleSlug: fallbackOrg.roleSlug,
        });
      }
    }

    return NextResponse.json({
      ok: true,
      deletedOrganizationId: targetOrgId,
      deletedOrganizationName: targetOrg.name,
      switchedToOrganizationId,
    });
  } catch (error) {
    console.error("[Organizations DELETE] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to delete organization.",
      },
      { status: 500 }
    );
  }
}




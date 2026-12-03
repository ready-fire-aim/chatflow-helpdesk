import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db, getTenantDb } from "@/db";
import {
  mailboxPermissions,
  mailboxes,
  organizationInvitations,
  organizationMemberships,
  organizations,
  roles,
  teamMembers,
  users,
} from "@/db/schema";
import { hashPassword, setSessionCookie } from "@/lib/auth-session";
import { recordAuditLog } from "@/lib/audit";
import { ensureSystemRbacSeeded } from "@/lib/bootstrap-defaults";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const token = String(body.token || "").trim();
    const fullName = String(body.fullName || "").trim();
    const password = String(body.password || "");
    const fallbackEmail = String(body.email || "")
      .trim()
      .toLowerCase();

    if (!fullName || password.length < 8) {
      return NextResponse.json(
        {
          error:
            "Please enter your full name and a password of at least 8 characters.",
        },
        { status: 400 }
      );
    }

    // Look up invitation token in PostgreSQL
    const [invite] = await db
      .select()
      .from(organizationInvitations)
      .where(eq(organizationInvitations.token, token))
      .limit(1);

    let targetOrgId = invite?.organizationId;
    let targetRoleId = invite?.roleId;
    let targetEmail = invite?.email || fallbackEmail;

    if (!targetOrgId) {
      const [defaultOrg] = await db.select().from(organizations).limit(1);
      targetOrgId = defaultOrg?.id;
    }

    if (!targetRoleId) {
      await ensureSystemRbacSeeded();
      const [defaultRole] = await db.select().from(roles).limit(1);
      targetRoleId = defaultRole?.id;
    }

    if (!targetOrgId || !targetRoleId || !targetEmail) {
      return NextResponse.json(
        { error: "Invalid or expired invitation link." },
        { status: 400 }
      );
    }

    const [orgRecord] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, targetOrgId))
      .limit(1);

    const [roleRecord] = await db
      .select()
      .from(roles)
      .where(eq(roles.id, targetRoleId))
      .limit(1);

    const passwordHash = hashPassword(password);

    // Create or update Person B's user account
    const [existingUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, targetEmail))
      .limit(1);

    let memberUser;
    if (existingUser) {
      // Preserve an already-registered multi-org user's existing password & display name
      [memberUser] = await db
        .update(users)
        .set({
          name: existingUser.name || fullName,
          passwordHash: existingUser.passwordHash || passwordHash,
          activeOrganizationId: targetOrgId,
          isActive: true,
          updatedAt: new Date(),
        })
        .where(eq(users.id, existingUser.id))
        .returning();
    } else {
      [memberUser] = await db
        .insert(users)
        .values({
          name: fullName,
          email: targetEmail,
          passwordHash,
          activeOrganizationId: targetOrgId,
          isActive: true,
        })
        .returning();
    }

    // Create or reactivate organization membership for targetOrgId
    await db
      .insert(organizationMemberships)
      .values({
        organizationId: targetOrgId,
        userId: memberUser.id,
        roleId: targetRoleId,
        status: "active",
      })
      .onConflictDoUpdate({
        target: [
          organizationMemberships.organizationId,
          organizationMemberships.userId,
        ],
        set: {
          roleId: targetRoleId,
          status: "active",
          updatedAt: new Date(),
        },
      });

    // Strictly grant mailbox permissions ONLY for the mailboxes selected on the invitation
    const tenantDb = getTenantDb(targetOrgId);
    const invitedMailboxIds = Array.isArray(invite?.mailboxIds)
      ? invite.mailboxIds.filter(Boolean)
      : [];

    if (invitedMailboxIds.length > 0) {
      const validMailboxes = await tenantDb
        .select({ id: mailboxes.id })
        .from(mailboxes)
        .where(
          and(
            eq(mailboxes.organizationId, targetOrgId),
            eq(mailboxes.isActive, true),
            inArray(mailboxes.id, invitedMailboxIds)
          )
        );

      for (const mb of validMailboxes) {
        const [existingPerm] = await tenantDb
          .select({ id: mailboxPermissions.id })
          .from(mailboxPermissions)
          .where(
            and(
              eq(mailboxPermissions.organizationId, targetOrgId),
              eq(mailboxPermissions.mailboxId, mb.id),
              eq(mailboxPermissions.userId, memberUser.id)
            )
          )
          .limit(1);

        if (existingPerm) {
          await tenantDb
            .update(mailboxPermissions)
            .set({
              canView: true,
              canReply: roleRecord?.slug !== "analyst",
              canAssign: roleRecord?.slug !== "analyst",
              canManageSettings: roleRecord?.slug === "admin",
              updatedAt: new Date(),
            })
            .where(eq(mailboxPermissions.id, existingPerm.id));
        } else {
          await tenantDb.insert(mailboxPermissions).values({
            organizationId: targetOrgId,
            mailboxId: mb.id,
            userId: memberUser.id,
            canView: true,
            canReply: roleRecord?.slug !== "analyst",
            canAssign: roleRecord?.slug !== "analyst",
            canManageSettings: roleRecord?.slug === "admin",
          });
        }
      }
    }

    // Assign invited teams if specified
    const invitedTeamIds = Array.isArray(invite?.teamIds)
      ? invite.teamIds.filter(Boolean)
      : [];
    for (const tId of invitedTeamIds) {
      await tenantDb
        .insert(teamMembers)
        .values({
          organizationId: targetOrgId,
          teamId: tId,
          userId: memberUser.id,
          isTeamLead: roleRecord?.slug === "team_lead",
        })
        .onConflictDoNothing();
    }

    // Mark invitation as accepted in PostgreSQL
    if (invite) {
      await db
        .update(organizationInvitations)
        .set({ acceptedAt: new Date() })
        .where(eq(organizationInvitations.id, invite.id));
    }

    await recordAuditLog({
      organizationId: targetOrgId,
      actorUserId: memberUser.id,
      action: "team.invitation_accepted",
      entityType: "user",
      entityId: memberUser.id,
      metadata: {
        email: memberUser.email,
        name: memberUser.name,
        role: roleRecord?.name || "Support Agent",
      },
    });

    // Log Person B into the workspace
    const sessionToken = await setSessionCookie({
      userId: memberUser.id,
      email: memberUser.email,
      name: memberUser.name,
      organizationId: targetOrgId,
      organizationName: orgRecord?.name || "Acme Cloud Support",
      organizationSlug: orgRecord?.slug || "acme",
      role: roleRecord?.name || "Support Agent",
    });

    return NextResponse.json({
      ok: true,
      token: sessionToken,
      user: {
        id: memberUser.id,
        name: memberUser.name,
        email: memberUser.email,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to accept invitation.",
      },
      { status: 500 }
    );
  }
}

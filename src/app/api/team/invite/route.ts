import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { eq, isNull, and, count, sql } from "drizzle-orm";
import { db, getTenantDb } from "@/db";
import {
  agentSignatures,
  conversations,
  mailboxConnections,
  mailboxPermissions,
  mailboxes,
  notificationPreferences,
  organizationInvitations,
  organizationMemberships,
  organizations,
  processedGmailEvents,
  roles,
  teamMembers,
  teams,
  users,
} from "@/db/schema";
import { getServerSession, revokeUserSessions } from "@/lib/auth-session";
import { sendViaMailboxProvider } from "@/lib/mailbox/router";
import { buildRfc5322Mime } from "@/workers/email-outbound";
import { USER_ROLES } from "@/lib/constants";
import { recordAuditLog } from "@/lib/audit";
import {
  ensureSystemRbacSeeded,
  resolveSystemRoleSlug,
} from "@/lib/bootstrap-defaults";
import { hasPermission } from "@/lib/permissions";
import { resolvePublicOrigin } from "@/lib/public-origin";
import {
  canSendSystemEmail,
  getSystemEmailFromAddress,
  isSystemSmtpConfigured,
  sendSystemEmail,
} from "@/lib/system-mailer";

const DEFAULT_ORG_ID = "11111111-1111-4111-8111-111111111111";

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function sendInvitationEmail(params: {
  orgId: string;
  orgName: string;
  recipientEmail: string;
  roleName: string;
  fullInviteUrl: string;
  inviterName?: string;
}): Promise<{ emailSent: boolean; sentFrom?: string; emailError?: string }> {
  const subject = `You're invited to join ${params.orgName} on HelpDesk`;
  const inviterLine = params.inviterName
    ? `${escapeHtml(params.inviterName)} has invited you`
    : "You have been invited";
  const safeOrgName = escapeHtml(params.orgName);
  const safeRoleName = escapeHtml(params.roleName);
  const safeUrl = escapeHtml(params.fullInviteUrl);

  const bodyHtml = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; width: 100%; max-width: 540px; box-sizing: border-box; margin: 0 auto; padding: 16px; color: #0f172a; line-height: 1.5;">
        <div style="border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; background: #ffffff;">
          <h2 style="margin: 0 0 12px; font-size: 18px; color: #0f172a;">Join ${safeOrgName} on HelpDesk</h2>
          <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6; color: #334155;">
            ${inviterLine} to join <strong>${safeOrgName}</strong> as <strong>${safeRoleName}</strong>.
          </p>
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 24px 0; border-collapse: separate;">
            <tr>
              <td align="center" bgcolor="#2563eb" style="background-color: #2563eb; border-radius: 8px;">
                <a href="${safeUrl}" target="_blank" style="display: inline-block; padding: 12px 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 14px; font-weight: 600; line-height: 20px; color: #ffffff; text-decoration: none; border-radius: 8px; white-space: nowrap;">
                  Accept Invitation
                </a>
              </td>
            </tr>
          </table>
          <p style="margin: 0 0 12px; font-size: 12px; line-height: 1.5; color: #64748b;">
            Or copy and paste this link into your browser:<br />
            <a href="${safeUrl}" style="color: #2563eb; word-break: break-all;">${safeUrl}</a>
          </p>
          <p style="margin: 0; font-size: 11px; color: #94a3b8; border-top: 1px solid #f1f5f9; padding-top: 14px;">
            This invitation link expires in 7 days.
          </p>
        </div>
      </div>
    `;
  const inviterPlain = params.inviterName
    ? `${params.inviterName} has invited you`
    : "You have been invited";
  const bodyText = `${inviterPlain} to join ${params.orgName} on HelpDesk as ${params.roleName}.\n\nAccept your invitation and set your password here:\n${params.fullInviteUrl}\n\nThis link expires in 7 days.`;

  try {
    const tenantDb = getTenantDb(params.orgId);
    const [connectedMb] = await tenantDb
      .select({
        mailboxId: mailboxes.id,
        mailboxName: mailboxes.name,
        mailboxEmail: mailboxes.email,
      })
      .from(mailboxes)
      .innerJoin(
        mailboxConnections,
        eq(mailboxes.id, mailboxConnections.mailboxId)
      )
      .where(
        and(
          eq(mailboxes.organizationId, params.orgId),
          eq(mailboxes.isActive, true),
          eq(mailboxConnections.status, "connected")
        )
      )
      .limit(1);

    let mailboxSendError: string | undefined;

    if (connectedMb) {
      try {
        const rawMime = await buildRfc5322Mime({
          fromName: "HelpDesk",
          fromEmail: connectedMb.mailboxEmail,
          to: [params.recipientEmail],
          subject,
          bodyText,
          bodyHtml,
          extraHeaders: {
            "Auto-Submitted": "auto-generated",
            "X-Auto-Response-Suppress": "All",
            "X-HelpDesk-System-Email": "team-invitation",
          },
        });

        const sentRes = await sendViaMailboxProvider({
          mailboxId: connectedMb.mailboxId,
          organizationId: params.orgId,
          rawMime,
        });

        if (sentRes?.id) {
          await tenantDb
            .insert(processedGmailEvents)
            .values({
              organizationId: params.orgId,
              mailboxId: connectedMb.mailboxId,
              gmailMessageId: sentRes.id,
              gmailThreadId: sentRes.threadId || null,
              processedAt: new Date(),
            })
            .onConflictDoNothing()
            .catch(() => { });
        }

        return { emailSent: true, sentFrom: connectedMb.mailboxEmail };
      } catch (mbErr) {
        mailboxSendError =
          mbErr instanceof Error ? mbErr.message : "Failed to send via mailbox.";
        console.warn(
          `[Team Invite] Mailbox send failed (${connectedMb.mailboxEmail}), attempting system email fallback:`,
          mailboxSendError
        );
      }
    }

    if (isSystemSmtpConfigured() || (await canSendSystemEmail())) {
      await sendSystemEmail({
        to: params.recipientEmail,
        subject,
        html: bodyHtml,
        text: bodyText,
      });
      return {
        emailSent: true,
        sentFrom: isSystemSmtpConfigured()
          ? getSystemEmailFromAddress()
          : "system fallback mailbox",
      };
    }

    return {
      emailSent: false,
      emailError:
        mailboxSendError ||
        "No connected mailbox found and Resend (RESEND_API_KEY) is not configured in Cloudflare Worker secrets.",
    };
  } catch (err) {
    return {
      emailSent: false,
      emailError:
        err instanceof Error ? err.message : "Failed to send invite email.",
    };
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({
        activeMembers: [],
        pendingInvitations: [],
        teams: [],
        mailboxes: [],
        personalSignatureHtml: "",
      });
    }
    const requestedOrgId = request.nextUrl.searchParams.get("organizationId");
    const orgId = requestedOrgId || session.organizationId;
    const userId = session.userId;

    if (requestedOrgId && requestedOrgId !== session.organizationId) {
      const canManageTarget = await hasPermission(
        userId,
        requestedOrgId,
        "team.manage"
      );
      const [userRec] = await db
        .select({ isSuperAdmin: users.isSuperAdmin })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      if (!canManageTarget && !userRec?.isSuperAdmin) {
        return NextResponse.json(
          { error: "Forbidden: insufficient permissions for target organization." },
          { status: 403 }
        );
      }
    }

    const tenantDb = getTenantDb(orgId);

    const [
      activeRows,
      allOrgMailboxes,
      allPerms,
      pendingRowsRaw,
      orgTeams,
      allTeamMembers,
      personalSigRows,
    ] = await Promise.all([
      db
        .select({
          membershipId: organizationMemberships.id,
          userId: users.id,
          name: users.name,
          email: users.email,
          roleName: roles.name,
          roleSlug: roles.slug,
          jobTitle: organizationMemberships.jobTitle,
          status: organizationMemberships.status,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
        .where(eq(organizationMemberships.organizationId, orgId)),

      tenantDb
        .select({ id: mailboxes.id, name: mailboxes.name, email: mailboxes.email })
        .from(mailboxes)
        .where(
          and(eq(mailboxes.organizationId, orgId), eq(mailboxes.isActive, true))
        ),

      tenantDb
        .select({
          userId: mailboxPermissions.userId,
          mailboxId: mailboxPermissions.mailboxId,
          canView: mailboxPermissions.canView,
        })
        .from(mailboxPermissions)
        .where(eq(mailboxPermissions.organizationId, orgId)),

      db
        .select({
          id: organizationInvitations.id,
          email: organizationInvitations.email,
          token: organizationInvitations.token,
          roleName: roles.name,
          mailboxIds: organizationInvitations.mailboxIds,
          expiresAt: organizationInvitations.expiresAt,
        })
        .from(organizationInvitations)
        .innerJoin(roles, eq(organizationInvitations.roleId, roles.id))
        .where(
          and(
            eq(organizationInvitations.organizationId, orgId),
            isNull(organizationInvitations.acceptedAt)
          )
        ),

      tenantDb
        .select()
        .from(teams)
        .where(eq(teams.organizationId, orgId)),

      tenantDb
        .select({
          teamId: teamMembers.teamId,
          userId: teamMembers.userId,
          isTeamLead: teamMembers.isTeamLead,
          userName: users.name,
        })
        .from(teamMembers)
        .innerJoin(users, eq(teamMembers.userId, users.id))
        .where(eq(teamMembers.organizationId, orgId)),

      tenantDb
        .select()
        .from(agentSignatures)
        .where(
          and(
            eq(agentSignatures.organizationId, orgId),
            eq(agentSignatures.userId, userId)
          )
        )
        .limit(1),
    ]);

    const mailboxEmailById = new Map(
      allOrgMailboxes.map((m) => [m.id, m.email])
    );

    const enrichedActiveMembers = activeRows.map((row) => {
      const isAdmin = row.roleSlug === "admin";
      if (isAdmin) {
        return {
          ...row,
          mailboxes: allOrgMailboxes.map((m) => m.email),
        };
      }
      const userPerms = allPerms.filter(
        (p) => p.userId === row.userId && p.canView
      );
      const permittedEmails = userPerms
        .map((p) => mailboxEmailById.get(p.mailboxId))
        .filter(Boolean) as string[];

      return {
        ...row,
        mailboxes: permittedEmails,
      };
    });

    const pendingRows = pendingRowsRaw.map((inv) => ({
      id: inv.id,
      email: inv.email,
      token: inv.token,
      roleName: inv.roleName,
      expiresAt: inv.expiresAt,
      mailboxes: (inv.mailboxIds || [])
        .map((id) => mailboxEmailById.get(id))
        .filter(Boolean) as string[],
    }));

    const enrichedTeams = orgTeams.map((t) => ({
      ...t,
      members: allTeamMembers.filter((tm) => tm.teamId === t.id),
    }));

    const [personalSig] = personalSigRows;

    return NextResponse.json({
      activeMembers: enrichedActiveMembers,
      pendingInvitations: pendingRows,
      teams: enrichedTeams,
      mailboxes: allOrgMailboxes,
      personalSignatureHtml: personalSig?.signatureHtml || "",
    });
  } catch (error) {
    console.error("[Team Invite GET] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load team members",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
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
    const canManageTeam =
      isAdmin || (await hasPermission(session.userId, orgId, "team.manage"));

    if (!canManageTeam) {
      return NextResponse.json(
        { error: "Forbidden: team.manage permission required." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const membershipId = String(body.membershipId || "");
    if (!membershipId) {
      return NextResponse.json(
        { error: "membershipId is required." },
        { status: 400 }
      );
    }

    const updateValues: Partial<typeof organizationMemberships.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (body.roleName || body.roleSlug) {
      await ensureSystemRbacSeeded();
      const targetSlug = resolveSystemRoleSlug(
        String(body.roleSlug || body.roleName)
      );

      const [roleRecord] = await db
        .select()
        .from(roles)
        .where(eq(roles.slug, targetSlug))
        .limit(1);

      if (roleRecord) {
        updateValues.roleId = roleRecord.id;
      }
    }

    if (body.status === "active" || body.status === "deactivated") {
      updateValues.status = body.status;
    }

    if (body.jobTitle !== undefined) {
      updateValues.jobTitle = body.jobTitle ? String(body.jobTitle).trim() : null;
    }

    const [updated] = await db
      .update(organizationMemberships)
      .set(updateValues)
      .where(
        and(
          eq(organizationMemberships.id, membershipId),
          eq(organizationMemberships.organizationId, orgId)
        )
      )
      .returning();

    if (!updated) {
      return NextResponse.json(
        { error: "Membership not found in active organization." },
        { status: 404 }
      );
    }

    if (body.status === "active") {
      await db
        .update(users)
        .set({
          isActive: true,
          updatedAt: new Date(),
        })
        .where(eq(users.id, updated.userId));
    } else if (body.status === "deactivated") {
      // Only mark global users.isActive=false if user has no remaining active memberships in other orgs
      const [otherActiveRow] = await db
        .select({ value: count() })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.userId, updated.userId),
            eq(organizationMemberships.status, "active")
          )
        );

      if (Number(otherActiveRow?.value || 0) === 0) {
        await db
          .update(users)
          .set({
            isActive: false,
            updatedAt: new Date(),
          })
          .where(eq(users.id, updated.userId));
      }

      // Immediately revoke database sessions for this user in this org & emit real-time logout
      await revokeUserSessions(updated.userId, orgId);
    // Revoke active sessions immediately
    await revokeUserSessions(updated.userId, orgId);
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId,
      action: "team.member_updated",
      entityType: "organization_membership",
      entityId: updated.id,
      metadata: {
        membershipId: updated.id,
        userId: updated.userId,
        status: updated.status,
        roleId: updated.roleId,
      },
    });

    return NextResponse.json({
      ok: true,
      membership: updated,
    });
  } catch (error) {
    console.error("[Team Invite GET] Error:", error);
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


export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const orgId = String(body.organizationId || session.organizationId || DEFAULT_ORG_ID);
    const currentUserId = session.userId;
    const tenantDb = getTenantDb(orgId);

    const isSameOrgAdmin =
      orgId === session.organizationId &&
      (session.role?.toLowerCase() === "administrator" ||
        session.roleSlug === USER_ROLES.ADMIN);

    let canManageTeam = isSameOrgAdmin;
    if (!canManageTeam) {
      canManageTeam = await hasPermission(session.userId, orgId, "team.manage");
    }
    if (!canManageTeam) {
      const [userRec] = await db
        .select({ isSuperAdmin: users.isSuperAdmin })
        .from(users)
        .where(eq(users.id, currentUserId))
        .limit(1);
      canManageTeam = Boolean(userRec?.isSuperAdmin);
    }

    if (body.action !== "save_signature" && !canManageTeam) {
      return NextResponse.json(
        { error: "Forbidden: team.manage permission required for target organization." },
        { status: 403 }
      );
    }

    // Action 1: Create Team (teams + teamMembers)
    if (body.action === "create_team") {
      const teamName = String(body.name || "").trim();
      if (!teamName) {
        return NextResponse.json(
          { error: "Team name is required." },
          { status: 400 }
        );
      }
      const [createdTeam] = await tenantDb
        .insert(teams)
        .values({
          organizationId: orgId,
          name: teamName,
          description: body.description ? String(body.description).trim() : null,
          color: body.color ? String(body.color) : "#3b82f6",
        })
        .returning();

      if (Array.isArray(body.memberUserIds)) {
        for (const uid of body.memberUserIds) {
          await tenantDb
            .insert(teamMembers)
            .values({
              organizationId: orgId,
              teamId: createdTeam.id,
              userId: String(uid),
              isTeamLead: uid === body.leadUserId,
            })
            .onConflictDoNothing();
        }
      }

      await recordAuditLog({
        organizationId: orgId,
        actorUserId: currentUserId,
        action: "team.created",
        entityType: "team",
        entityId: createdTeam.id,
        metadata: { name: createdTeam.name },
      });

      return NextResponse.json({ ok: true, team: createdTeam });
    }

    // Action 2: Save Personal Agent Signature (agentSignatures)
    if (body.action === "save_signature") {
      const sigHtml = String(body.signatureHtml || "");
      const [existingSig] = await tenantDb
        .select()
        .from(agentSignatures)
        .where(
          and(
            eq(agentSignatures.organizationId, orgId),
            eq(agentSignatures.userId, currentUserId)
          )
        )
        .limit(1);

      if (existingSig) {
        await tenantDb
          .update(agentSignatures)
          .set({ signatureHtml: sigHtml, updatedAt: new Date() })
          .where(eq(agentSignatures.id, existingSig.id));
      } else {
        await tenantDb.insert(agentSignatures).values({
          organizationId: orgId,
          userId: currentUserId,
          signatureHtml: sigHtml,
          isDefault: true,
        });
      }

      await recordAuditLog({
        organizationId: orgId,
        actorUserId: currentUserId,
        action: "agent.signature_updated",
        entityType: "agent_signature",
        entityId: currentUserId,
        metadata: { length: sigHtml.length },
      });

      return NextResponse.json({ ok: true, signatureHtml: sigHtml });
    }

    // Action 3: Resend Pending Invitation
    if (body.action === "resend_invite") {
      const invitationId = String(body.invitationId || "").trim();
      if (!invitationId) {
        return NextResponse.json(
          { error: "invitationId is required." },
          { status: 400 }
        );
      }

      const [pendingInvite] = await db
        .select({
          id: organizationInvitations.id,
          email: organizationInvitations.email,
          token: organizationInvitations.token,
          expiresAt: organizationInvitations.expiresAt,
          roleName: roles.name,
          orgName: organizations.name,
        })
        .from(organizationInvitations)
        .innerJoin(roles, eq(organizationInvitations.roleId, roles.id))
        .innerJoin(
          organizations,
          eq(organizationInvitations.organizationId, organizations.id)
        )
        .where(
          and(
            eq(organizationInvitations.id, invitationId),
            eq(organizationInvitations.organizationId, orgId),
            isNull(organizationInvitations.acceptedAt)
          )
        )
        .limit(1);

      if (!pendingInvite) {
        return NextResponse.json(
          { error: "Pending invitation not found." },
          { status: 404 }
        );
      }

      if (pendingInvite.expiresAt && pendingInvite.expiresAt <= new Date()) {
        await db
          .update(organizationInvitations)
          .set({ expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) })
          .where(eq(organizationInvitations.id, pendingInvite.id));
      }

      const relativeInviteUrl = `/invite/${pendingInvite.token}?email=${encodeURIComponent(
        pendingInvite.email
      )}&role=${encodeURIComponent(pendingInvite.roleName)}&org=${encodeURIComponent(
        pendingInvite.orgName || "Acme Cloud Support"
      )}`;
      const fullInviteUrl = `${resolvePublicOrigin(request)}${relativeInviteUrl}`;

      const emailDispatch = await sendInvitationEmail({
        orgId,
        orgName: pendingInvite.orgName || "HelpDesk Workspace",
        recipientEmail: pendingInvite.email,
        roleName: pendingInvite.roleName,
        fullInviteUrl,
        inviterName: session?.name,
      });

      await recordAuditLog({
        organizationId: orgId,
        actorUserId: currentUserId,
        action: "team.invitation_resent",
        entityType: "organization_invitation",
        entityId: pendingInvite.id,
        metadata: {
          invitedEmail: pendingInvite.email,
          emailSent: emailDispatch.emailSent,
          sentFrom: emailDispatch.sentFrom || null,
        },
      });

      return NextResponse.json({
        ok: true,
        emailSent: emailDispatch.emailSent,
        sentFrom: emailDispatch.sentFrom || null,
        emailError: emailDispatch.emailError || null,
        fullInviteUrl,
      });
    }

    const email = String(body.email || "")
      .trim()
      .toLowerCase();
    const roleLabel = String(body.role || "Support Agent");

    const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (!email || !EMAIL_REGEX.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid, complete email address (e.g. name@domain.com)." },
        { status: 400 }
      );
    }

    // Prevent duplicate member or duplicate pending invitation in the same organization
    const [existingMember] = await db
      .select({
        membershipId: organizationMemberships.id,
        status: organizationMemberships.status,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(users.email, email)
        )
      )
      .limit(1);

    if (existingMember) {
      return NextResponse.json(
        {
          error:
            existingMember.status === "deactivated"
              ? `${email} is already in this organization (currently deactivated). Reactivate them in the Team Members table instead.`
              : `${email} is already a member of this organization. Use Edit to update their role or permitted mailboxes.`,
        },
        { status: 400 }
      );
    }

    const [existingPendingInvite] = await db
      .select({ id: organizationInvitations.id })
      .from(organizationInvitations)
      .where(
        and(
          eq(organizationInvitations.organizationId, orgId),
          eq(organizationInvitations.email, email),
          isNull(organizationInvitations.acceptedAt)
        )
      )
      .limit(1);

    if (existingPendingInvite) {
      return NextResponse.json(
        {
          error: `A pending invitation already exists for ${email} in this organization. Copy its invite link or delete it first.`,
        },
        { status: 400 }
      );
    }

    await ensureSystemRbacSeeded();
    const targetSlug = resolveSystemRoleSlug(roleLabel);

    const [roleRecord] = await db
      .select()
      .from(roles)
      .where(eq(roles.slug, targetSlug))
      .limit(1);

    if (!roleRecord) {
      return NextResponse.json(
        { error: "Selected role not found in database." },
        { status: 400 }
      );
    }

    const [orgRecord] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    // Enforce Configurable Agent Seat Limit (`max_agents`)
    const [activeSeatsRow] = await db
      .select({ value: count() })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.status, "active")
        )
      );

    const [pendingSeatsRow] = await db
      .select({ value: count() })
      .from(organizationInvitations)
      .where(
        and(
          eq(organizationInvitations.organizationId, orgId),
          isNull(organizationInvitations.acceptedAt)
        )
      );

    const usedSeats =
      Number(activeSeatsRow?.value || 0) + Number(pendingSeatsRow?.value || 0);
    const maxSeats = orgRecord?.maxAgents ?? 10;

    if (usedSeats >= maxSeats) {
      return NextResponse.json(
        {
          error: `Agent seat limit reached (${usedSeats}/${maxSeats} seats used). Increase your Configurable Agent Limit under "Organizations & Seat Limits" to invite more team members.`,
        },
        { status: 403 }
      );
    }

    let inviterId = session?.userId;
    if (!inviterId) {
      const [firstUser] = await db.select().from(users).limit(1);
      inviterId = firstUser?.id;
    }

    if (!inviterId) {
      return NextResponse.json(
        { error: "No active admin user found to issue invitation." },
        { status: 400 }
      );
    }

    // Resolve selected mailboxes & team in target organization so invite acceptance grants ONLY these
    const requestedMailboxes: string[] = Array.isArray(body.mailboxes)
      ? body.mailboxes.map((m: unknown) => String(m).trim().toLowerCase()).filter(Boolean)
      : [];
    let resolvedMailboxIds: string[] = [];

    if (requestedMailboxes.length > 0) {
      const orgMailboxes = await tenantDb
        .select({ id: mailboxes.id, email: mailboxes.email })
        .from(mailboxes)
        .where(
          and(eq(mailboxes.organizationId, orgId), eq(mailboxes.isActive, true))
        );
      resolvedMailboxIds = orgMailboxes
        .filter(
          (mb) =>
            requestedMailboxes.includes(mb.id.toLowerCase()) ||
            requestedMailboxes.includes(mb.email.toLowerCase())
        )
        .map((mb) => mb.id);
    }

    const requestedTeam = String(body.teamId || body.team || "").trim();
    let resolvedTeamIds: string[] = [];
    if (requestedTeam) {
      const orgTeams = await tenantDb
        .select({ id: teams.id, name: teams.name })
        .from(teams)
        .where(eq(teams.organizationId, orgId));
      const matchedTeam = orgTeams.find(
        (t) =>
          t.id === requestedTeam ||
          t.name.toLowerCase() === requestedTeam.toLowerCase()
      );
      if (matchedTeam) {
        resolvedTeamIds = [matchedTeam.id];
      }
    }

    const token = `inv_${randomBytes(16).toString("hex")}`;
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const [invitation] = await db
      .insert(organizationInvitations)
      .values({
        organizationId: orgId,
        email,
        roleId: roleRecord.id,
        teamIds: resolvedTeamIds,
        mailboxIds: resolvedMailboxIds,
        invitedByUserId: inviterId,
        token,
        expiresAt,
      })
      .returning();

    const relativeInviteUrl = `/invite/${invitation.token}?email=${encodeURIComponent(
      invitation.email
    )}&role=${encodeURIComponent(roleRecord.name)}&org=${encodeURIComponent(
      orgRecord?.name || "Acme Cloud Support"
    )}`;
    const fullInviteUrl = `${resolvePublicOrigin(request)}${relativeInviteUrl}`;

    const emailDispatch = await sendInvitationEmail({
      orgId,
      orgName: orgRecord?.name || "HelpDesk Workspace",
      recipientEmail: invitation.email,
      roleName: roleRecord.name,
      fullInviteUrl,
      inviterName: session?.name,
    });

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: inviterId,
      action: "team.member_invited",
      entityType: "organization_invitation",
      entityId: invitation.id,
      metadata: {
        invitedEmail: email,
        role: roleRecord.name,
        seatsUsedAfterInvite: usedSeats + 1,
        maxAgents: maxSeats,
        emailSent: emailDispatch.emailSent,
        sentFrom: emailDispatch.sentFrom || null,
      },
    });

    return NextResponse.json({
      ok: true,
      emailSent: emailDispatch.emailSent,
      sentFrom: emailDispatch.sentFrom || null,
      emailError: emailDispatch.emailError || null,
      invitation: {
        id: invitation.id,
        email: invitation.email,
        token: invitation.token,
        role: roleRecord.name,
        organizationName: orgRecord?.name || "Acme Cloud Support",
        inviteUrl: relativeInviteUrl,
        fullInviteUrl,
      },
    });
  } catch (error) {
    console.error("[Team Invite GET] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create team invitation",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const orgId = String(
      body.organizationId ||
      request.nextUrl.searchParams.get("organizationId") ||
      session.organizationId
    );
    const membershipId = body.membershipId
      ? String(body.membershipId)
      : request.nextUrl.searchParams.get("membershipId");
    const invitationId = body.invitationId
      ? String(body.invitationId)
      : request.nextUrl.searchParams.get("invitationId");

    if (!membershipId && !invitationId) {
      return NextResponse.json(
        { error: "membershipId or invitationId is required." },
        { status: 400 }
      );
    }

    const isAdmin =
      session.role?.toLowerCase() === "administrator" ||
      session.roleSlug === "admin";
    const canManageTeam =
      (isAdmin && orgId === session.organizationId) ||
      (await hasPermission(session.userId, orgId, "team.manage"));

    if (!canManageTeam) {
      return NextResponse.json(
        { error: "Forbidden: Administrator or team.manage permission required." },
        { status: 403 }
      );
    }

    // 1. Delete / Revoke Pending Invitation
    if (invitationId) {
      const [deletedInvite] = await db
        .delete(organizationInvitations)
        .where(
          and(
            eq(organizationInvitations.id, invitationId),
            eq(organizationInvitations.organizationId, orgId),
            isNull(organizationInvitations.acceptedAt)
          )
        )
        .returning();

      if (!deletedInvite) {
        return NextResponse.json(
          { error: "Pending invitation not found." },
          { status: 404 }
        );
      }

      await recordAuditLog({
        organizationId: orgId,
        actorUserId: session.userId,
        action: "team.invitation_revoked",
        entityType: "organization_invitation",
        entityId: deletedInvite.id,
        metadata: {
          email: deletedInvite.email,
        },
      });

      return NextResponse.json({
        ok: true,
        deletedType: "invitation",
        freedSeat: true,
      });
    }

    // 2. Delete Organization Membership & Clean Up Access / Seat
    const [targetMembership] = await db
      .select({
        id: organizationMemberships.id,
        userId: organizationMemberships.userId,
        status: organizationMemberships.status,
        roleSlug: roles.slug,
        userEmail: users.email,
        userName: users.name,
      })
      .from(organizationMemberships)
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.id, String(membershipId)),
          eq(organizationMemberships.organizationId, orgId)
        )
      )
      .limit(1);

    if (!targetMembership) {
      return NextResponse.json(
        { error: "Team member not found in this organization." },
        { status: 404 }
      );
    }

    if (targetMembership.userId === session.userId) {
      return NextResponse.json(
        { error: "You cannot delete your own membership from the organization." },
        { status: 400 }
      );
    }

    // Prevent deleting the last active Administrator
    if (
      targetMembership.roleSlug === USER_ROLES.ADMIN &&
      targetMembership.status === "active"
    ) {
      const [otherAdminRow] = await db
        .select({ value: count() })
        .from(organizationMemberships)
        .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
        .where(
          and(
            eq(organizationMemberships.organizationId, orgId),
            eq(organizationMemberships.status, "active"),
            eq(roles.slug, USER_ROLES.ADMIN)
          )
        );
      if (Number(otherAdminRow?.value || 0) <= 1) {
        return NextResponse.json(
          {
            error:
              "Cannot delete the last active Administrator in the organization.",
          },
          { status: 400 }
        );
      }
    }

    // Revoke active sessions immediately
    await revokeUserSessions(targetMembership.userId, orgId);

    // Clean up tenant-scoped data for this user in this org
    try {
      const tenantDb = getTenantDb(orgId);
      await tenantDb
        .update(conversations)
        .set({ assignedUserId: null, updatedAt: new Date() })
        .where(
          and(
            eq(conversations.organizationId, orgId),
            eq(conversations.assignedUserId, targetMembership.userId)
          )
        );
      await tenantDb
        .delete(mailboxPermissions)
        .where(
          and(
            eq(mailboxPermissions.organizationId, orgId),
            eq(mailboxPermissions.userId, targetMembership.userId)
          )
        );
      await tenantDb
        .delete(teamMembers)
        .where(
          and(
            eq(teamMembers.organizationId, orgId),
            eq(teamMembers.userId, targetMembership.userId)
          )
        );
      await tenantDb
        .delete(agentSignatures)
        .where(
          and(
            eq(agentSignatures.organizationId, orgId),
            eq(agentSignatures.userId, targetMembership.userId)
          )
        );
      await tenantDb
        .delete(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.organizationId, orgId),
            eq(notificationPreferences.userId, targetMembership.userId)
          )
        );
    } catch (tenantCleanupErr) {
      console.warn("[team-delete] Tenant cleanup warning:", tenantCleanupErr);
    }

    // Remove the membership (immediately frees 1 agent seat)
    await db
      .delete(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.id, targetMembership.id),
          eq(organizationMemberships.organizationId, orgId)
        )
      );

    // If user has no remaining active memberships in any org, mark users.isActive = false
    const [remainingActiveRow] = await db
      .select({ value: count() })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.userId, targetMembership.userId),
          eq(organizationMemberships.status, "active")
        )
      );

    if (Number(remainingActiveRow?.value || 0) === 0) {
      await db
        .update(users)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(users.id, targetMembership.userId));
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: "team.member_deleted",
      entityType: "organization_membership",
      entityId: targetMembership.id,
      metadata: {
        deletedUserId: targetMembership.userId,
        deletedEmail: targetMembership.userEmail,
        deletedName: targetMembership.userName,
      },
    });

    return NextResponse.json({
      ok: true,
      deletedType: "membership",
      freedSeat: true,
    });
  } catch (error) {
    console.error("[Team Invite GET] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to delete team member.",
      },
      { status: 500 }
    );
  }
}


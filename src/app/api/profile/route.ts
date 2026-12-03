import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, gt, ne } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import { agentSignatures, organizations, sessions, users } from "@/db/schema";
import {
  getServerSession,
  hashPassword,
  verifyPassword,
} from "@/lib/auth-session";
import { getUserEffectivePermissions } from "@/lib/permissions";

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const db = getTenantDb(orgId);

    const [
      userRows,
      orgRows,
      sigRows,
      effective,
      sessionRows,
    ] = await Promise.all([
      db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          image: users.image,
          timezone: users.timezone,
          locale: users.locale,
          isSuperAdmin: users.isSuperAdmin,
        })
        .from(users)
        .where(eq(users.id, session.userId))
        .limit(1),

      orgId
        ? db
            .select({
              id: organizations.id,
              name: organizations.name,
              slug: organizations.slug,
              settings: organizations.settings,
            })
            .from(organizations)
            .where(eq(organizations.id, orgId))
            .limit(1)
        : Promise.resolve([]),

      orgId
        ? db
            .select({ signatureHtml: agentSignatures.signatureHtml })
            .from(agentSignatures)
            .where(
              and(
                eq(agentSignatures.organizationId, orgId),
                eq(agentSignatures.userId, session.userId)
              )
            )
            .limit(1)
        : Promise.resolve([]),

      orgId
        ? getUserEffectivePermissions(session.userId, orgId)
        : Promise.resolve({
            roleSlug: "agent",
            roleName: "Support Agent",
            isAdmin: false,
            canManageTeam: false,
            canManageMailboxes: false,
            canManageOrganizations: false,
            canManageRoles: false,
            canManageWorkflows: false,
            canManageKb: false,
            canViewReports: false,
            permissions: {},
          }),

      publicDb
        .select({
          sessionToken: sessions.sessionToken,
          ipAddress: sessions.ipAddress,
          userAgent: sessions.userAgent,
          createdAt: sessions.createdAt,
          expires: sessions.expires,
        })
        .from(sessions)
        .where(
          and(
            eq(sessions.userId, session.userId),
            gt(sessions.expires, new Date())
          )
        )
        .orderBy(desc(sessions.createdAt))
        .limit(20),
    ]);

    const [userRecord] = userRows;
    if (!userRecord) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const org = orgRows[0];
    const orgRecord: {
      id: string;
      name: string;
      slug: string;
      allowAgentPersonalSignatures: boolean;
    } | null = org
      ? {
          id: org.id,
          name: org.name,
          slug: org.slug,
          allowAgentPersonalSignatures: Boolean(
            org.settings?.allowAgentPersonalSignatures
          ),
        }
      : null;

    const signatureHtml = sigRows[0]?.signatureHtml || "";

    const activeSessions = sessionRows.map((row) => ({
      id: row.sessionToken.slice(0, 12),
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      createdAt: row.createdAt,
      expires: row.expires,
      isCurrent: Boolean(
        session.sessionId && row.sessionToken === session.sessionId
      ),
    }));

    return NextResponse.json({
      user: {
        ...userRecord,
        roleSlug: effective.roleSlug,
        roleName: effective.roleName,
      },
      organization: orgRecord,
      signatureHtml,
      permissions: effective,
      activeSessions,
    });
  } catch (error) {
    console.error("[Profile GET] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load profile",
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

    const orgId = session.organizationId;
    const db = getTenantDb(orgId);
    const body = await request.json().catch(() => ({}));

    // 0a. Revoke all other active sessions
    if (body.action === "revoke_other_sessions") {
      if (session.sessionId) {
        await publicDb
          .delete(sessions)
          .where(
            and(
              eq(sessions.userId, session.userId),
              ne(sessions.sessionToken, session.sessionId)
            )
          );
      } else {
        await publicDb
          .delete(sessions)
          .where(eq(sessions.userId, session.userId));
      }
      return NextResponse.json({
        ok: true,
        message: "Other active sessions revoked.",
      });
    }

    // 0b. Handle password change
    if (typeof body.newPassword === "string" && body.newPassword.length > 0) {
      if (body.newPassword.length < 8) {
        return NextResponse.json(
          { error: "New password must be at least 8 characters long." },
          { status: 400 }
        );
      }

      const [userAuthRow] = await publicDb
        .select({ passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.id, session.userId))
        .limit(1);

      if (userAuthRow?.passwordHash) {
        if (
          !body.currentPassword ||
          !verifyPassword(String(body.currentPassword), userAuthRow.passwordHash)
        ) {
          return NextResponse.json(
            { error: "Current password is incorrect." },
            { status: 400 }
          );
        }
      }

      await publicDb
        .update(users)
        .set({
          passwordHash: hashPassword(body.newPassword),
          updatedAt: new Date(),
        })
        .where(eq(users.id, session.userId));
    }

    // 1. Update basic user details
    const updates: Partial<{
      name: string;
      timezone: string;
      locale: string;
      image: string | null;
    }> = {};

    if (typeof body.name === "string" && body.name.trim().length > 0) {
      updates.name = body.name.trim();
    }
    if (typeof body.timezone === "string" && body.timezone.trim().length > 0) {
      updates.timezone = body.timezone.trim();
    }
    if (typeof body.locale === "string" && body.locale.trim().length > 0) {
      updates.locale = body.locale.trim();
    }
    if (body.image !== undefined) {
      updates.image = body.image ? String(body.image).trim() : null;
    }

    if (Object.keys(updates).length > 0) {
      await db.update(users).set(updates).where(eq(users.id, session.userId));
    }

    // 2. Upsert or clear signature if provided (controlled by Org Admin setting)
    let updatedSignatureHtml = body.signatureHtml;
    if (orgId && typeof body.signatureHtml === "string") {
      const [org] = await db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);

      const isAdmin =
        session.role?.toLowerCase() === "administrator" ||
        session.roleSlug === "admin";
      const allowPersonal = Boolean(org?.settings?.allowAgentPersonalSignatures);

      if (!isAdmin && !allowPersonal) {
        // Ignore or reject signature edits when disabled by Org Admin
        updatedSignatureHtml = undefined;
      } else {
        const trimmedSig = body.signatureHtml.trim();
        const [existingSig] = await db
          .select({ id: agentSignatures.id })
          .from(agentSignatures)
          .where(
            and(
              eq(agentSignatures.organizationId, orgId),
              eq(agentSignatures.userId, session.userId)
            )
          )
          .limit(1);

        if (!trimmedSig) {
          if (existingSig) {
            await db
              .delete(agentSignatures)
              .where(eq(agentSignatures.id, existingSig.id));
          }
          updatedSignatureHtml = "";
        } else if (existingSig) {
          await db
            .update(agentSignatures)
            .set({
              signatureHtml: body.signatureHtml,
              updatedAt: new Date(),
            })
            .where(eq(agentSignatures.id, existingSig.id));
        } else {
          await db.insert(agentSignatures).values({
            organizationId: orgId,
            userId: session.userId,
            signatureHtml: body.signatureHtml,
            isDefault: true,
          });
        }
      }
    }

    return NextResponse.json({
      ok: true,
      message: "Profile updated successfully.",
      signatureHtml: updatedSignatureHtml,
    });
  } catch (error) {
    console.error("[Profile PATCH] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to update profile",
      },
      { status: 500 }
    );
  }
}


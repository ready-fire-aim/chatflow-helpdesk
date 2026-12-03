import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { db, getTenantDb } from "@/db";
import {
  mailboxes,
  mailboxPermissions,
  organizationInvitations,
  organizationMemberships,
  organizations,
  roles,
  users,
} from "@/db/schema";
import { setSessionCookie } from "@/lib/auth-session";
import { recordAuditLog } from "@/lib/audit";
import { buildPublicUrl } from "@/lib/public-origin";

type GoogleOAuthMode = "login" | "register" | "invite";

interface ParsedOAuthState {
  mode: GoogleOAuthMode;
  plan?: string;
  callbackUrl?: string;
}

const SAFE_PLAN_RE = /^[a-z0-9_-]{1,40}$/i;

function sanitizeCallbackUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\")
  ) {
    return undefined;
  }
  return trimmed;
}

function parseOAuthState(rawState: string | null): ParsedOAuthState {
  if (!rawState) return { mode: "login" };

  if (rawState === "login" || rawState === "register" || rawState === "invite") {
    return { mode: rawState };
  }

  try {
    const decoded = Buffer.from(rawState, "base64url").toString("utf8");
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    const rawMode = parsed.mode;
    const mode: GoogleOAuthMode =
      rawMode === "register" || rawMode === "invite" ? rawMode : "login";
    const rawPlan = typeof parsed.plan === "string" ? parsed.plan.trim() : "";
    const plan = SAFE_PLAN_RE.test(rawPlan) ? rawPlan.toLowerCase() : undefined;
    const callbackUrl = sanitizeCallbackUrl(parsed.callbackUrl);
    return { mode, plan, callbackUrl };
  } catch {
    return { mode: "login" };
  }
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const code = searchParams.get("code");
  const error = searchParams.get("error");
  const oauthState = parseOAuthState(searchParams.get("state"));
  const errorBasePath = oauthState.mode === "register" ? "/register" : "/login";

  if (error || !code) {
    return NextResponse.redirect(
      buildPublicUrl(
        `${errorBasePath}?error=${encodeURIComponent(error || "oauth_cancelled")}`,
        request
      )
    );
  }

  try {
    const clientId = process.env.GOOGLE_CLIENT_ID || "";
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
    const redirectUri = buildPublicUrl(
      "/api/auth/google/callback",
      request
    ).toString();

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(
        buildPublicUrl(
          `${errorBasePath}?error=google_token_exchange_failed`,
          request
        )
      );
    }

    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;
    if (!accessToken) {
      return NextResponse.redirect(
        buildPublicUrl(
          `${errorBasePath}?error=google_missing_access_token`,
          request
        )
      );
    }

    // 1. Fetch authenticated Google user profile
    const userInfoRes = await fetch(
      "https://www.googleapis.com/oauth2/v2/userinfo",
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (!userInfoRes.ok) {
      return NextResponse.redirect(
        buildPublicUrl(`${errorBasePath}?error=google_userinfo_failed`, request)
      );
    }

    const profile = (await userInfoRes.json()) as {
      id?: string;
      email?: string;
      name?: string;
      picture?: string;
    };

    const email = (profile.email || "").trim().toLowerCase();
    if (!email) {
      return NextResponse.redirect(
        buildPublicUrl(`${errorBasePath}?error=google_email_missing`, request)
      );
    }

    const displayName =
      (profile.name || "").trim() || email.split("@")[0] || "Agent";

    // 2. Look up existing user or provision via pending invite / Google registration
    let [userRecord] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!userRecord) {
      const [pendingInvite] = await db
        .select()
        .from(organizationInvitations)
        .where(
          and(
            eq(organizationInvitations.email, email),
            isNull(organizationInvitations.acceptedAt)
          )
        )
        .limit(1);

      if (pendingInvite) {
        [userRecord] = await db
          .insert(users)
          .values({
            name: displayName,
            email,
            image: profile.picture || null,
            activeOrganizationId: pendingInvite.organizationId,
            isActive: true,
            emailVerified: new Date(),
          })
          .returning();

        await db
          .insert(organizationMemberships)
          .values({
            organizationId: pendingInvite.organizationId,
            userId: userRecord.id,
            roleId: pendingInvite.roleId,
            status: "active",
          })
          .onConflictDoNothing();

        const tenantDb = getTenantDb(pendingInvite.organizationId);
        const orgMailboxes = await tenantDb
          .select({ id: mailboxes.id })
          .from(mailboxes)
          .where(
            and(
              eq(mailboxes.organizationId, pendingInvite.organizationId),
              eq(mailboxes.isActive, true)
            )
          );

        for (const mb of orgMailboxes) {
          await tenantDb
            .insert(mailboxPermissions)
            .values({
              organizationId: pendingInvite.organizationId,
              mailboxId: mb.id,
              userId: userRecord.id,
              canView: true,
              canReply: true,
              canAssign: true,
              canManageSettings: false,
            })
            .onConflictDoNothing();
        }

        await db
          .update(organizationInvitations)
          .set({ acceptedAt: new Date() })
          .where(eq(organizationInvitations.id, pendingInvite.id));
      } else if (oauthState.mode === "register") {
        // Align with email/password registration: create account and route to plan/workspace onboarding
        [userRecord] = await db
          .insert(users)
          .values({
            name: displayName,
            email,
            passwordHash: null,
            image: profile.picture || null,
            isSuperAdmin: false,
            isActive: true,
            timezone: "UTC",
            activeOrganizationId: null,
            emailVerified: new Date(),
            lastSeenAt: new Date(),
          })
          .returning();

        await recordAuditLog({
          organizationId: null,
          actorUserId: userRecord.id,
          action: "auth.google_registered",
          entityType: "user",
          entityId: userRecord.id,
          metadata: { email: userRecord.email },
        });

        await setSessionCookie({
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

        return NextResponse.redirect(buildPublicUrl("/onboarding/workspace", request));
      } else {
        return NextResponse.redirect(
          buildPublicUrl(
            "/register?error=account_not_found_please_register",
            request
          )
        );
      }
    }

    if (!userRecord.isActive) {
      return NextResponse.redirect(
        buildPublicUrl("/login?error=account_deactivated", request)
      );
    }

    // 3. Resolve user's active organization memberships
    const memberships = await db
      .select({
        organizationId: organizationMemberships.organizationId,
        orgName: organizations.name,
        orgSlug: organizations.slug,
        orgStatus: organizations.status,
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
        await db
          .update(users)
          .set({
            image: userRecord.image || profile.picture || null,
            lastSeenAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(users.id, userRecord.id));

        await setSessionCookie({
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

        return NextResponse.redirect(
          buildPublicUrl(oauthState.callbackUrl || "/onboarding/workspace", request)
        );
      }

      // Check if user has any deactivated/inactive memberships vs hasn't finished onboarding yet
      const [anyMembership] = await db
        .select({ id: organizationMemberships.id })
        .from(organizationMemberships)
        .where(eq(organizationMemberships.userId, userRecord.id))
        .limit(1);

      if (anyMembership) {
        return NextResponse.redirect(
          buildPublicUrl(
            "/login?error=no_active_organization_membership",
            request
          )
        );
      }

      await db
        .update(users)
        .set({
          image: userRecord.image || profile.picture || null,
          lastSeenAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userRecord.id));

      await setSessionCookie({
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

      return NextResponse.redirect(buildPublicUrl("/onboarding/workspace", request));
    }

    const activeMembership =
      memberships.find(
        (m) =>
          m.organizationId === userRecord.activeOrganizationId &&
          m.orgStatus !== "suspended"
      ) ||
      memberships.find((m) => m.orgStatus !== "suspended") ||
      memberships[0];

    if (activeMembership.orgStatus === "suspended") {
      return NextResponse.redirect(
        buildPublicUrl("/login?error=workspace_suspended", request)
      );
    }

    await db
      .update(users)
      .set({
        activeOrganizationId: activeMembership.organizationId,
        image: userRecord.image || profile.picture || null,
        emailVerified: userRecord.emailVerified ?? new Date(),
        lastSeenAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userRecord.id));

    await recordAuditLog({
      organizationId: activeMembership.organizationId,
      actorUserId: userRecord.id,
      action: "auth.google_signed_in",
      entityType: "user",
      entityId: userRecord.id,
      metadata: {
        email: userRecord.email,
        role: activeMembership.roleName,
      },
    });

    // 4. Issue signed HTTP-only session cookie
    await setSessionCookie({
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

    const destination = oauthState.callbackUrl || "/inbox";
    return NextResponse.redirect(buildPublicUrl(destination, request));
  } catch (err) {
    console.error("[auth/google/callback] OAuth error:", err);
    return NextResponse.redirect(
      buildPublicUrl(`${errorBasePath}?error=google_oauth_exception`, request)
    );
  }
}

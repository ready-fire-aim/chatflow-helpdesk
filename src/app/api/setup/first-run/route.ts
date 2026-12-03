import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import {
  organizations,
  organizationMemberships,
  systemSettings,
  teams,
  users,
} from "@/db/schema";
import { hashPassword, setSessionCookie } from "@/lib/auth-session";
import { ensureSystemRbacSeeded } from "@/lib/bootstrap-defaults";
import { USER_ROLES } from "@/lib/constants";
import { getEnvVar } from "@/cloudflare/env";

const RATE_LIMIT_KEY = "first_run:rate_limit";
const MAX_FAILED_ATTEMPTS = 10;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

type RateLimitState = {
  attempts: number;
  windowStart: number;
};

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Compare against dummy buffer to avoid leaking length timing trivially
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

async function isInstanceInitialized(): Promise<boolean> {
  const [existing] = await db.select({ id: users.id }).from(users).limit(1);
  return Boolean(existing);
}

async function getRateLimitRecord(): Promise<{
  id: string | null;
  state: RateLimitState;
}> {
  const [row] = await db
    .select()
    .from(systemSettings)
    .where(
      and(
        isNull(systemSettings.organizationId),
        eq(systemSettings.key, RATE_LIMIT_KEY)
      )
    )
    .limit(1);

  const now = Date.now();
  if (!row) {
    return { id: null, state: { attempts: 0, windowStart: now } };
  }

  const raw = (row.value || {}) as Partial<RateLimitState>;
  const windowStart =
    typeof raw.windowStart === "number" ? raw.windowStart : now;
  const attempts = typeof raw.attempts === "number" ? raw.attempts : 0;

  if (now - windowStart > LOCKOUT_WINDOW_MS) {
    return { id: row.id, state: { attempts: 0, windowStart: now } };
  }
  return { id: row.id, state: { attempts, windowStart } };
}

async function saveRateLimitRecord(
  id: string | null,
  state: RateLimitState
): Promise<void> {
  if (id) {
    await db
      .update(systemSettings)
      .set({ value: state, updatedAt: new Date() })
      .where(eq(systemSettings.id, id));
  } else {
    await db.insert(systemSettings).values({
      organizationId: null,
      key: RATE_LIMIT_KEY,
      value: state,
      description: "First-run setup password rate-limit state",
    });
  }
}

/**
 * GET /api/setup/first-run
 * Returns whether the self-hosted HelpDesk instance has already been initialized.
 */
export async function GET() {
  try {
    const initialized = await isInstanceInitialized();
    const setupPasswordRequired = Boolean(
      (getEnvVar("HELPDESK_SETUP_PASSWORD") || "").trim()
    );
    return NextResponse.json({
      initialized,
      setupPasswordRequired,
    });
  } catch (error) {
    console.error("[setup/first-run] GET error:", error);
    return NextResponse.json(
      { error: "Unable to read database initialization state." },
      { status: 500 }
    );
  }
}

/**
 * POST /api/setup/first-run
 * Bootstraps the initial Workspace, Administrator account, RBAC roles, and default Support Team.
 * Permanently disabled once at least one user exists in D1.
 */
export async function POST(request: NextRequest) {
  try {
    if (await isInstanceInitialized()) {
      return NextResponse.json(
        {
          error:
            "This HelpDesk instance is already initialized. Please sign in at /login.",
        },
        { status: 409 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      setupPassword?: string;
      workspaceName?: string;
      adminName?: string;
      adminEmail?: string;
      password?: string;
      timezone?: string;
    };

    // 1. Validate HELPDESK_SETUP_PASSWORD if configured
    const expectedSetupPassword = (
      getEnvVar("HELPDESK_SETUP_PASSWORD") || ""
    ).trim();

    if (expectedSetupPassword) {
      const rateLimit = await getRateLimitRecord();
      if (rateLimit.state.attempts >= MAX_FAILED_ATTEMPTS) {
        return NextResponse.json(
          {
            error:
              "Too many invalid setup password attempts. Please wait 15 minutes and try again.",
          },
          { status: 429 }
        );
      }

      const provided = String(body.setupPassword || "").trim();
      if (!provided || !timingSafeCompare(provided, expectedSetupPassword)) {
        await saveRateLimitRecord(rateLimit.id, {
          attempts: rateLimit.state.attempts + 1,
          windowStart: rateLimit.state.windowStart,
        });
        return NextResponse.json(
          { error: "Invalid setup password." },
          { status: 403 }
        );
      }
    }

    // 2. Validate form fields
    const workspaceName = String(body.workspaceName || "").trim();
    const adminEmail = String(body.adminEmail || "").trim().toLowerCase();
    const adminName =
      String(body.adminName || "").trim() ||
      adminEmail
        .split("@")[0]
        .replace(/[._-]+/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase()) ||
      "Admin";
    const password = String(body.password || "");
    const timezone = String(body.timezone || "UTC").trim() || "UTC";

    if (!workspaceName || workspaceName.length < 2) {
      return NextResponse.json(
        { error: "Workspace name must be at least 2 characters." },
        { status: 400 }
      );
    }
    if (!adminEmail || !adminEmail.includes("@")) {
      return NextResponse.json(
        { error: "Please enter a valid administrator email address." },
        { status: 400 }
      );
    }
    if (!password || password.length < 8) {
      return NextResponse.json(
        { error: "Administrator password must be at least 8 characters." },
        { status: 400 }
      );
    }

    // Double-check initialization immediately before writing to prevent races
    if (await isInstanceInitialized()) {
      return NextResponse.json(
        { error: "This HelpDesk instance is already initialized." },
        { status: 409 }
      );
    }

    // 3. Seed RBAC roles & permissions
    const seededRoleIds = await ensureSystemRbacSeeded();
    const adminRoleId = seededRoleIds[USER_ROLES.ADMIN];
    if (!adminRoleId) {
      throw new Error("Failed to seed built-in Administrator role.");
    }

    // 4. Create initial Organization
    const slug =
      workspaceName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "workspace";

    const [org] = await db
      .insert(organizations)
      .values({
        name: workspaceName,
        slug,
        planTier: "self_hosted",
        maxAgents: 9999,
        maxMailboxes: 9999,
        defaultTimezone: timezone,
        lastConversationNumber: 1000,
        status: "active",
      })
      .returning();

    // 5. Create Administrator User
    const [adminUser] = await db
      .insert(users)
      .values({
        name: adminName,
        email: adminEmail,
        passwordHash: hashPassword(password),
        emailVerified: new Date(),
        isActive: true,
        isSuperAdmin: true,
        activeOrganizationId: org.id,
        timezone,
      })
      .returning();

    // 6. Link Administrator to Organization
    await db.insert(organizationMemberships).values({
      organizationId: org.id,
      userId: adminUser.id,
      roleId: adminRoleId,
      status: "active",
    });

    // 7. Seed Default Support Team
    await db.insert(teams).values({
      organizationId: org.id,
      name: "General Support",
      description: "Default customer support team",
      color: "#2563eb",
    });

    // 8. Clear any failed setup rate-limit counter
    await db
      .delete(systemSettings)
      .where(
        and(
          isNull(systemSettings.organizationId),
          eq(systemSettings.key, RATE_LIMIT_KEY)
        )
      );

    // 9. Issue signed HTTP-only session cookie
    await setSessionCookie({
      userId: adminUser.id,
      email: adminUser.email,
      name: adminUser.name,
      organizationId: org.id,
      organizationName: org.name,
      organizationSlug: org.slug,
      role: "Administrator",
      roleSlug: USER_ROLES.ADMIN,
      isSuperAdmin: true,
    });

    return NextResponse.json({
      ok: true,
      redirectUrl: "/inbox",
      organization: {
        id: org.id,
        name: org.name,
        slug: org.slug,
      },
      user: {
        id: adminUser.id,
        name: adminUser.name,
        email: adminUser.email,
      },
    });
  } catch (error) {
    console.error("[setup/first-run] POST error:", error);
    return NextResponse.json(
      { error: "Failed to initialize your HelpDesk workspace." },
      { status: 500 }
    );
  }
}

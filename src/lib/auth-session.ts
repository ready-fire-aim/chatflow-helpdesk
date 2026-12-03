import {
  randomBytes,
  pbkdf2Sync,
  scryptSync,
  timingSafeEqual,
  createHmac,
} from "node:crypto";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import {
  organizationMemberships,
  organizations,
  roles,
  sessions,
  users,
} from "@/db/schema";
import { getEnvVar } from "@/cloudflare/env";

import {
  getServerCached,
  invalidateServerCachePrefix,
  setServerCached,
} from "./server-ttl-cache";

const SESSION_COOKIE_NAME = "hs_session";
const SESSION_CACHE_TTL_MS = 15_000;
const PBKDF2_ITERATIONS = 100_000;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getAuthSecret(): string {
  return (
    getEnvVar("AUTH_SECRET") ||
    "dev-auth-secret-change-in-production-32-bytes-minimum-key"
  );
}

export function invalidateAuthSessionCache(userId?: string): void {
  invalidateServerCachePrefix(userId ? `session:${userId}:` : "session:");
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derivedKey = pbkdf2Sync(
    password,
    salt,
    PBKDF2_ITERATIONS,
    32,
    "sha256"
  ).toString("hex");
  return `pbkdf2:${PBKDF2_ITERATIONS}:${salt}:${derivedKey}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (storedHash.startsWith("pbkdf2:")) {
    const [, iterStr, salt, key] = storedHash.split(":");
    const iterations = Number(iterStr);
    if (!salt || !key || !Number.isFinite(iterations) || iterations < 1000) {
      return false;
    }
    const keyBuf = Buffer.from(key, "hex");
    const derivedBuf = pbkdf2Sync(
      password,
      salt,
      iterations,
      keyBuf.length,
      "sha256"
    );
    if (keyBuf.length !== derivedBuf.length) return false;
    return timingSafeEqual(keyBuf, derivedBuf);
  }

  // Backward compatibility for legacy scrypt hashes
  const [salt, key] = storedHash.split(":");
  if (!salt || !key) return false;
  const keyBuf = Buffer.from(key, "hex");
  const derivedBuf = scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return timingSafeEqual(keyBuf, derivedBuf);
}

export interface SessionPayload {
  userId: string;
  email: string;
  name: string;
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: string;
  roleSlug?: string;
  isSuperAdmin?: boolean;
  activeOrganizationId?: string | null;
  user?: {
    id: string;
    email: string;
    name: string;
    isSuperAdmin: boolean;
    activeOrganizationId: string | null;
  };
  sessionId?: string;
  iat?: number;
  exp?: number;
  sessionTimeoutMinutes?: number;
  idleTimeoutMinutes?: number;
}

export function signSessionToken(payload: SessionPayload): string {
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const sig = createHmac("sha256", getAuthSecret())
    .update(data)
    .digest("base64url");
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  try {
    const [data, sig] = token.split(".");
    if (!data || !sig) return null;
    const expectedSig = createHmac("sha256", getAuthSecret())
      .update(data)
      .digest("base64url");
    if (sig !== expectedSig) return null;
    const decoded = JSON.parse(
      Buffer.from(data, "base64url").toString("utf8")
    ) as SessionPayload;

    if (decoded.exp && Math.floor(Date.now() / 1000) > decoded.exp) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export async function setSessionCookie(payload: SessionPayload) {
  // Fetch organization session timeout setting (default 24h = 1440 mins)
  let sessionTimeoutMinutes = 1440;
  let idleTimeoutMinutes = 0;

  if (UUID_REGEX.test(payload.organizationId)) {
    const [orgRow] = await db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, payload.organizationId))
      .limit(1);

    if (orgRow?.settings?.sessionTimeoutMinutes) {
      sessionTimeoutMinutes = Math.max(
        5,
        Math.min(20160, Number(orgRow.settings.sessionTimeoutMinutes))
      );
    }
    if (orgRow?.settings?.idleTimeoutMinutes) {
      idleTimeoutMinutes = Math.max(
        0,
        Number(orgRow.settings.idleTimeoutMinutes)
      );
    }
  }

  const ttlSeconds = sessionTimeoutMinutes * 60;
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + ttlSeconds;
  const expiresAt = new Date(expSec * 1000);
  const sessionToken = payload.sessionId || randomBytes(32).toString("hex");

  // Persist or update session row in PostgreSQL `sessions` table
  if (UUID_REGEX.test(payload.userId)) {
    await db
      .insert(sessions)
      .values({
        sessionToken,
        userId: payload.userId,
        activeOrganizationId: UUID_REGEX.test(payload.organizationId)
          ? payload.organizationId
          : null,
        expires: expiresAt,
      })
      .onConflictDoUpdate({
        target: sessions.sessionToken,
        set: {
          activeOrganizationId: UUID_REGEX.test(payload.organizationId)
            ? payload.organizationId
            : null,
          expires: expiresAt,
        },
      });
  }

  const fullPayload: SessionPayload = {
    ...payload,
    sessionId: sessionToken,
    iat: nowSec,
    exp: expSec,
    sessionTimeoutMinutes,
    idleTimeoutMinutes,
  };

  const token = signSessionToken(fullPayload);
  invalidateAuthSessionCache(payload.userId);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: ttlSeconds,
  });
  cookieStore.delete("hs_logged_out");
  return token;
}

async function getIncomingSessionToken(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const cookieToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (cookieToken) {
      return cookieToken;
    }
  } catch {
    // Ignore when called outside a cookie context
  }

  try {
    const headerStore = await headers();
    const authHeader = headerStore.get("authorization");
    if (authHeader) {
      const match = authHeader.match(/^Bearer\s+(.+)$/i);
      if (match?.[1]) {
        return match[1].trim();
      }
    }
  } catch {
    // Ignore when called outside a request header context
  }

  return null;
}

export async function clearSessionCookie() {
  const cookieStore = await cookies();
  const existingToken = await getIncomingSessionToken();
  if (existingToken) {
    const verified = verifySessionToken(existingToken);
    if (verified?.userId) {
      invalidateAuthSessionCache(verified.userId);
    }
    if (verified?.sessionId) {
      await db
        .delete(sessions)
        .where(eq(sessions.sessionToken, verified.sessionId))
        .catch(() => {});
    }
  }

  cookieStore.delete(SESSION_COOKIE_NAME);
  cookieStore.set("hs_logged_out", "1", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
}

/**
 * Revokes active database sessions for a user (e.g. on deactivation or Force Sign Out).
 */
export async function revokeUserSessions(
  userId: string,
  organizationId?: string
): Promise<void> {
  if (!UUID_REGEX.test(userId)) return;
  invalidateAuthSessionCache(userId);
  if (organizationId && UUID_REGEX.test(organizationId)) {
    await db
      .delete(sessions)
      .where(
        and(
          eq(sessions.userId, userId),
          eq(sessions.activeOrganizationId, organizationId)
        )
      );
  } else {
    await db.delete(sessions).where(eq(sessions.userId, userId));
  }
}

export const getServerSession = cache(
  async (): Promise<SessionPayload | null> => {
    const token = await getIncomingSessionToken();
    if (!token) {
      return null;
    }

    const verified = verifySessionToken(token);
    if (
      !verified ||
      !UUID_REGEX.test(verified.userId) ||
      !verified.sessionId
    ) {
      return null;
    }

    const sessionCacheKey = `session:${verified.userId}:${verified.sessionId}:${verified.organizationId || "none"}`;
    const cachedSession = getServerCached<SessionPayload>(sessionCacheKey);
    if (cachedSession) {
      return cachedSession;
    }

    const getRemainingTtlMs = () => {
      if (!verified.exp) return SESSION_CACHE_TTL_MS;
      return Math.min(
        SESSION_CACHE_TTL_MS,
        Math.max(0, verified.exp * 1000 - Date.now())
      );
    };

    try {
      const now = new Date();

      // Case A: User has an active organization ID
      if (verified.organizationId && UUID_REGEX.test(verified.organizationId)) {
        const [row] = await db
          .select({
            sessionExpires: sessions.expires,
            userIsActive: users.isActive,
            userIsSuperAdmin: users.isSuperAdmin,
            userName: users.name,
            userEmail: users.email,
            membershipStatus: organizationMemberships.status,
            roleName: roles.name,
            roleSlug: roles.slug,
            orgName: organizations.name,
            orgSlug: organizations.slug,
            orgSettings: organizations.settings,
          })
          .from(sessions)
          .innerJoin(users, eq(sessions.userId, users.id))
          .leftJoin(
            organizationMemberships,
            and(
              eq(organizationMemberships.userId, users.id),
              eq(organizationMemberships.organizationId, verified.organizationId)
            )
          )
          .leftJoin(roles, eq(organizationMemberships.roleId, roles.id))
          .leftJoin(
            organizations,
            eq(organizations.id, verified.organizationId)
          )
          .where(
            and(
              eq(sessions.sessionToken, verified.sessionId),
              eq(sessions.userId, verified.userId),
              gt(sessions.expires, now)
            )
          )
          .limit(1);

        if (row && row.userIsActive) {
          // If super admin OR active member of org
          if (row.userIsSuperAdmin || row.membershipStatus === "active") {
            const sessionTimeoutMinutes = Math.max(
              5,
              Math.min(
                20160,
                Number(row.orgSettings?.sessionTimeoutMinutes ?? 1440)
              )
            );
            const idleTimeoutMinutes = Math.max(
              0,
              Number(row.orgSettings?.idleTimeoutMinutes ?? 0)
            );

            const resultPayload: SessionPayload = {
              userId: verified.userId,
              email: row.userEmail,
              name: row.userName,
              organizationId: verified.organizationId,
              organizationName: row.orgName || "Workspace",
              organizationSlug: row.orgSlug || "workspace",
              role: row.roleName || (row.userIsSuperAdmin ? "Super Admin" : "Administrator"),
              roleSlug: row.roleSlug || (row.userIsSuperAdmin ? "super_admin" : "admin"),
              isSuperAdmin: row.userIsSuperAdmin,
              activeOrganizationId: verified.organizationId,
              user: {
                id: verified.userId,
                email: row.userEmail,
                name: row.userName,
                isSuperAdmin: row.userIsSuperAdmin,
                activeOrganizationId: verified.organizationId,
              },
              sessionId: verified.sessionId,
              iat: verified.iat,
              exp: verified.exp,
              sessionTimeoutMinutes,
              idleTimeoutMinutes,
            };
            setServerCached(sessionCacheKey, resultPayload, getRemainingTtlMs());
            return resultPayload;
          }
        }
      }

      // Case B: Super Admin without org, or newly registered customer pending onboarding
      const [userRow] = await db
        .select({
          sessionExpires: sessions.expires,
          userIsActive: users.isActive,
          userIsSuperAdmin: users.isSuperAdmin,
          userName: users.name,
          userEmail: users.email,
        })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(
          and(
            eq(sessions.sessionToken, verified.sessionId),
            eq(sessions.userId, verified.userId),
            gt(sessions.expires, now)
          )
        )
        .limit(1);

      if (!userRow || !userRow.userIsActive) {
        return null;
      }

      const fallbackPayload: SessionPayload = {
        userId: verified.userId,
        email: userRow.userEmail,
        name: userRow.userName,
        organizationId: "",
        organizationName: userRow.userIsSuperAdmin ? "Platform Operations" : "Pending Onboarding",
        organizationSlug: "",
        role: userRow.userIsSuperAdmin ? "Super Admin" : "Customer",
        roleSlug: userRow.userIsSuperAdmin ? "super_admin" : "customer",
        isSuperAdmin: userRow.userIsSuperAdmin,
        activeOrganizationId: null,
        user: {
          id: verified.userId,
          email: userRow.userEmail,
          name: userRow.userName,
          isSuperAdmin: userRow.userIsSuperAdmin,
          activeOrganizationId: null,
        },
        sessionId: verified.sessionId,
        iat: verified.iat,
        exp: verified.exp,
      };
      setServerCached(sessionCacheKey, fallbackPayload, getRemainingTtlMs());
      return fallbackPayload;
    } catch {
      return null;
    }
  }
);

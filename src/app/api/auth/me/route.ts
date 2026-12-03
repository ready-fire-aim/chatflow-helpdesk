import { NextRequest, NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import {
  clearSessionCookie,
  getServerSession,
  revokeUserSessions,
} from "@/lib/auth-session";
import { getUserEffectivePermissions } from "@/lib/permissions";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({
      authenticated: false,
      user: null,
    });
  }

  const [userRow, summary] = await Promise.all([
    db
      .select({ image: users.image })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1)
      .then((rows) => rows[0] || null),
    session.userId && session.organizationId
      ? getUserEffectivePermissions(session.userId, session.organizationId)
      : Promise.resolve({ permissions: {} as Record<string, boolean> }),
  ]);

  return NextResponse.json({
    authenticated: true,
    user: {
      ...session,
      image: userRow?.image || null,
      permissions: summary.permissions,
    },
  });
}

export async function DELETE(request: NextRequest) {
  const revokeAll = request.nextUrl.searchParams.get("all") === "true";
  if (revokeAll) {
    const session = await getServerSession();
    if (session?.userId) {
      await revokeUserSessions(session.userId);
    }
  }
  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}

import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { outboxEvents } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

export const dynamic = "force-dynamic";

/**
 * Cloudflare Workers-compatible real-time event feed.
 * Uses lightweight D1 outbox polling (`?since=<epochMs>`) instead of persistent
 * PostgreSQL LISTEN/NOTIFY connections, keeping CPU/connection costs near zero.
 */
export async function GET(request: NextRequest) {
  const session = await getServerSession();
  const targetOrgId = session?.organizationId;
  if (!targetOrgId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sinceRaw = Number(request.nextUrl.searchParams.get("since") || "0");
  const sinceDate =
    Number.isFinite(sinceRaw) && sinceRaw > 0
      ? new Date(sinceRaw)
      : new Date(Date.now() - 10_000);

  const rows = await db
    .select({
      id: outboxEvents.id,
      organizationId: outboxEvents.organizationId,
      eventType: outboxEvents.eventType,
      payload: outboxEvents.payload,
      createdAt: outboxEvents.createdAt,
    })
    .from(outboxEvents)
    .where(
      and(
        eq(outboxEvents.organizationId, targetOrgId),
        gt(outboxEvents.createdAt, sinceDate)
      )
    )
    .orderBy(asc(outboxEvents.createdAt))
    .limit(50);

  const events = rows.map((row) => ({
    id: row.id,
    organizationId: row.organizationId,
    eventType: row.eventType,
    timestamp: row.createdAt ? row.createdAt.getTime() : Date.now(),
    ...(row.payload || {}),
  }));

  const nextCursor =
    rows.length > 0 && rows[rows.length - 1].createdAt
      ? rows[rows.length - 1].createdAt.getTime()
      : Date.now();

  return NextResponse.json({
    status: "connected",
    organizationId: targetOrgId,
    events,
    nextCursor,
  });
}

import { NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { backgroundJobs, outboxEvents } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { QUEUE_NAMES } from "@/workers/queues";

export async function GET() {
  try {
    const session = await getServerSession();
    const orgId = session?.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const [outboxRows, jobRows] = await Promise.all([
      db
        .select({
          pending: sql<number>`COALESCE(SUM(CASE WHEN ${outboxEvents.status} = 'pending' THEN 1 ELSE 0 END), 0)`,
          dispatched: sql<number>`COALESCE(SUM(CASE WHEN ${outboxEvents.status} = 'dispatched' THEN 1 ELSE 0 END), 0)`,
          failed: sql<number>`COALESCE(SUM(CASE WHEN ${outboxEvents.status} = 'failed' THEN 1 ELSE 0 END), 0)`,
        })
        .from(outboxEvents)
        .where(eq(outboxEvents.organizationId, orgId)),

      db
        .select({
          name: backgroundJobs.queueName,
          pending: sql<number>`COALESCE(SUM(CASE WHEN ${backgroundJobs.status} = 'pending' THEN 1 ELSE 0 END), 0)`,
          active: sql<number>`COALESCE(SUM(CASE WHEN ${backgroundJobs.status} = 'processing' THEN 1 ELSE 0 END), 0)`,
          completed: sql<number>`COALESCE(SUM(CASE WHEN ${backgroundJobs.status} = 'completed' THEN 1 ELSE 0 END), 0)`,
          failed: sql<number>`COALESCE(SUM(CASE WHEN ${backgroundJobs.status} = 'failed' THEN 1 ELSE 0 END), 0)`,
        })
        .from(backgroundJobs)
        .where(eq(backgroundJobs.organizationId, orgId))
        .groupBy(backgroundJobs.queueName),
    ]);

    const outboxStats = outboxRows[0];
    const queueCountsMap = new Map<
      string,
      { pending: number; active: number; completed: number; failed: number }
    >();

    for (const r of jobRows) {
      queueCountsMap.set(r.name, {
        pending: Number(r.pending || 0),
        active: Number(r.active || 0),
        completed: Number(r.completed || 0),
        failed: Number(r.failed || 0),
      });
    }

    const queues = Object.values(QUEUE_NAMES).map((name) => {
      const counts = queueCountsMap.get(name) || {
        pending: 0,
        active: 0,
        completed: 0,
        failed: 0,
      };
      return {
        name,
        status: "active",
        deadLetterQueue: `${name}-dlq`,
        ...counts,
      };
    });

    return NextResponse.json({
      status: "ok",
      organizationId: orgId,
      outbox: {
        pending: Number(outboxStats?.pending || 0),
        dispatched: Number(outboxStats?.dispatched || 0),
        failed: Number(outboxStats?.failed || 0),
      },
      queues,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to inspect queues",
      },
      { status: 500 }
    );
  }
}

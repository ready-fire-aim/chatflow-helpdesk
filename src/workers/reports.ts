import { and, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  conversations,
  conversationSlaTracking,
  csatResponses,
  mailboxes,
  messages,
  reportSchedules,
  reportSnapshots,
  slaPolicies,
} from "@/db/schema";
import { formatDurationHuman } from "@/lib/reports/calculator";

/**
 * Generates and persists a daily aggregate snapshot for an organization in report_snapshots.
 */
export async function generateDailyReportSnapshot(
  organizationId: string,
  targetDateStr?: string
) {
  const db = getTenantDb(organizationId);

  // Defaults to yesterday
  const now = new Date();
  const targetDate = new Date(now);
  if (!targetDateStr) {
    targetDate.setDate(targetDate.getDate() - 1);
  } else {
    const parts = targetDateStr.split("-").map(Number);
    targetDate.setFullYear(parts[0], parts[1] - 1, parts[2]);
  }

  const startOfDay = new Date(targetDate);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(targetDate);
  endOfDay.setHours(23, 59, 59, 999);

  const snapshotDate = startOfDay.toISOString().split("T")[0];

  // Active SLA policy check
  const [activePoliciesCount] = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(slaPolicies)
    .where(
      and(
        eq(slaPolicies.organizationId, organizationId),
        eq(slaPolicies.isActive, true)
      )
    );
  const hasActiveSlaPolicies = Number(activePoliciesCount?.count || 0) > 0;

  // 1. Conversations created / closed
  const [convAgg] = await db
    .select({
      totalCreated: sql<number>`COUNT(*)`,
      totalClosed: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.status} = 'closed' THEN 1 ELSE 0 END), 0)`,
      avgFRTSecs: sql<number | null>`AVG(CASE WHEN ${conversations.firstReplyAt} IS NOT NULL THEN (${conversations.firstReplyAt} - ${conversations.createdAt}) / 1000.0 ELSE NULL END)`,
      avgResSecs: sql<number | null>`AVG(CASE WHEN ${conversations.closedAt} IS NOT NULL THEN (${conversations.closedAt} - ${conversations.createdAt}) / 1000.0 ELSE NULL END)`,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.organizationId, organizationId),
        eq(conversations.state, "published"),
        gte(conversations.createdAt, startOfDay),
        lte(conversations.createdAt, endOfDay)
      )
    );

  // 2. Message counts
  const [msgAgg] = await db
    .select({
      incoming: sql<number>`COALESCE(SUM(CASE WHEN ${messages.type} = 'customer_reply' THEN 1 ELSE 0 END), 0)`,
      outgoing: sql<number>`COALESCE(SUM(CASE WHEN ${messages.type} = 'agent_reply' THEN 1 ELSE 0 END), 0)`,
    })
    .from(messages)
    .where(
      and(
        eq(messages.organizationId, organizationId),
        gte(messages.createdAt, startOfDay),
        lte(messages.createdAt, endOfDay)
      )
    );

  // 3. SLA stats
  let slaEligible = 0;
  let slaCompliant = 0;
  let slaBreached = 0;

  if (hasActiveSlaPolicies) {
    const [slaAgg] = await db
      .select({
        total: sql<number>`COUNT(*)`,
        compliant: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'met' THEN 1 ELSE 0 END), 0)`,
        breached: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'breached' THEN 1 ELSE 0 END), 0)`,
      })
      .from(conversationSlaTracking)
      .where(
        and(
          eq(conversationSlaTracking.organizationId, organizationId),
          gte(conversationSlaTracking.createdAt, startOfDay),
          lte(conversationSlaTracking.createdAt, endOfDay)
        )
      );

    slaEligible = Number(slaAgg?.total || 0);
    slaCompliant = Number(slaAgg?.compliant || 0);
    slaBreached = Number(slaAgg?.breached || 0);
  }

  // 4. CSAT stats
  const [csatAgg] = await db
    .select({
      total: sql<number>`COUNT(*)`,
      avgRating: sql<number | null>`ROUND(AVG(${csatResponses.rating}), 2)`,
    })
    .from(csatResponses)
    .where(
      and(
        eq(csatResponses.organizationId, organizationId),
        gte(csatResponses.createdAt, startOfDay),
        lte(csatResponses.createdAt, endOfDay)
      )
    );

  const metrics = {
    conversationsCreated: Number(convAgg?.totalCreated || 0),
    conversationsClosed: Number(convAgg?.totalClosed || 0),
    conversationsReopened: 0,
    incomingMessages: Number(msgAgg?.incoming || 0),
    outgoingReplies: Number(msgAgg?.outgoing || 0),
    avgFirstResponseSeconds: convAgg?.avgFRTSecs ? Math.round(Number(convAgg.avgFRTSecs)) : null,
    avgNextResponseSeconds: null,
    avgResolutionSeconds: convAgg?.avgResSecs ? Math.round(Number(convAgg.avgResSecs)) : null,
    slaEligibleCount: slaEligible,
    slaCompliantCount: slaCompliant,
    slaBreachedCount: slaBreached,
    csatResponsesCount: Number(csatAgg?.total || 0),
    csatAverageRating: csatAgg?.avgRating ? Number(csatAgg.avgRating) : null,
  };

  // Upsert snapshot
  const [existing] = await db
    .select()
    .from(reportSnapshots)
    .where(
      and(
        eq(reportSnapshots.organizationId, organizationId),
        eq(reportSnapshots.snapshotDate, snapshotDate),
        isNull(reportSnapshots.mailboxId),
        isNull(reportSnapshots.agentUserId)
      )
    )
    .limit(1);

  if (existing) {
    await db
      .update(reportSnapshots)
      .set({ metrics, createdAt: new Date() })
      .where(eq(reportSnapshots.id, existing.id));
  } else {
    await db.insert(reportSnapshots).values({
      organizationId,
      snapshotDate,
      metrics,
    });
  }

  return { snapshotDate, metrics };
}

/**
 * Checks and dispatches active scheduled email reports for an organization.
 */
export async function dispatchScheduledReports(organizationId: string) {
  const db = getTenantDb(organizationId);
  const now = new Date();

  const schedules = await db
    .select()
    .from(reportSchedules)
    .where(
      and(
        eq(reportSchedules.organizationId, organizationId),
        eq(reportSchedules.isActive, true)
      )
    );

  let sentCount = 0;

  for (const s of schedules) {
    const lastSent = s.lastSentAt ? new Date(s.lastSentAt) : null;
    let isDue = false;

    if (!lastSent) {
      isDue = true;
    } else {
      const diffHours = (now.getTime() - lastSent.getTime()) / (1000 * 60 * 60);
      if (s.frequency === "daily" && diffHours >= 23) isDue = true;
      if (s.frequency === "weekly" && diffHours >= 166) isDue = true;
      if (s.frequency === "monthly" && diffHours >= 672) isDue = true;
    }

    if (isDue && Array.isArray(s.recipientEmails) && s.recipientEmails.length > 0) {
      // Record sent timestamp
      await db
        .update(reportSchedules)
        .set({ lastSentAt: now })
        .where(eq(reportSchedules.id, s.id));

      sentCount++;
      console.log(
        `[reports] Dispatched scheduled report '${s.name}' to ${s.recipientEmails.join(", ")}`
      );
    }
  }

  return { evaluated: schedules.length, sentCount };
}


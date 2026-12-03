import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  conversations,
  conversationSlaTracking,
  csatResponses,
  csatSurveys,
  mailboxes,
  messages,
  organizationMemberships,
  slaPolicies,
  users,
} from "@/db/schema";

export interface ReportFilters {
  startDate: Date;
  endDate: Date;
  mailboxId?: string | null;
  agentUserId?: string | null;
  teamId?: string | null;
}

/**
 * Parses a standard date preset or custom range into inclusive Date boundaries.
 */
export function parseDateRange(
  preset: string = "last_30_days",
  customStart?: string | null,
  customEnd?: string | null
): {
  startDate: Date;
  endDate: Date;
  previousStartDate: Date;
  previousEndDate: Date;
  preset: string;
} {
  const now = new Date();
  let start = new Date(now);
  let end = new Date(now);

  switch (preset) {
    case "today": {
      start.setHours(0, 0, 0, 0);
      end.setHours(23, 59, 59, 999);
      break;
    }
    case "yesterday": {
      start.setDate(start.getDate() - 1);
      start.setHours(0, 0, 0, 0);
      end.setDate(end.getDate() - 1);
      end.setHours(23, 59, 59, 999);
      break;
    }
    case "last_7_days": {
      start.setDate(start.getDate() - 6);
      start.setHours(0, 0, 0, 0);
      end.setHours(23, 59, 59, 999);
      break;
    }
    case "this_month": {
      start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      end.setHours(23, 59, 59, 999);
      break;
    }
    case "last_month": {
      start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
      end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
      break;
    }
    case "custom": {
      if (customStart && customEnd) {
        start = new Date(customStart);
        start.setHours(0, 0, 0, 0);
        end = new Date(customEnd);
        end.setHours(23, 59, 59, 999);
      } else {
        start.setDate(start.getDate() - 29);
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);
      }
      break;
    }
    case "last_30_days":
    default: {
      start.setDate(start.getDate() - 29);
      start.setHours(0, 0, 0, 0);
      end.setHours(23, 59, 59, 999);
      break;
    }
  }

  // Calculate equivalent previous comparison period
  const durationMs = end.getTime() - start.getTime();
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - durationMs);

  return {
    startDate: start,
    endDate: end,
    previousStartDate: prevStart,
    previousEndDate: prevEnd,
    preset,
  };
}

export function formatDurationHuman(seconds: number | null): string {
  if (seconds === null || isNaN(seconds) || seconds <= 0) return "—";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) {
    return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

/**
 * Calculates high-level overview KPIs, trends, and period-over-period percentage deltas.
 */
export async function getOverviewReport(
  orgId: string,
  filters: ReportFilters,
  prevFilters?: { startDate: Date; endDate: Date }
) {
  const db = getTenantDb(orgId);

  // Build query conditions
  const convConditions = [
    eq(conversations.organizationId, orgId),
    eq(conversations.state, "published"),
    gte(conversations.createdAt, filters.startDate),
    lte(conversations.createdAt, filters.endDate),
  ];

  if (filters.mailboxId && filters.mailboxId !== "all") {
    convConditions.push(eq(conversations.mailboxId, filters.mailboxId));
  }
  if (filters.agentUserId && filters.agentUserId !== "all") {
    convConditions.push(eq(conversations.assignedUserId, filters.agentUserId));
  }
  if (filters.teamId && filters.teamId !== "all") {
    convConditions.push(eq(conversations.assignedTeamId, filters.teamId));
  }

  const msgConditions = [
    eq(messages.organizationId, orgId),
    gte(messages.createdAt, filters.startDate),
    lte(messages.createdAt, filters.endDate),
  ];
  if (filters.mailboxId && filters.mailboxId !== "all") {
    msgConditions.push(eq(messages.mailboxId, filters.mailboxId));
  }
  if (filters.agentUserId && filters.agentUserId !== "all") {
    msgConditions.push(eq(messages.senderUserId, filters.agentUserId));
  }

  const csatConditions = [
    eq(csatResponses.organizationId, orgId),
    gte(csatResponses.createdAt, filters.startDate),
    lte(csatResponses.createdAt, filters.endDate),
  ];
  if (filters.mailboxId && filters.mailboxId !== "all") {
    csatConditions.push(eq(csatResponses.mailboxId, filters.mailboxId));
  }
  if (filters.agentUserId && filters.agentUserId !== "all") {
    csatConditions.push(eq(csatResponses.agentUserId, filters.agentUserId));
  }

  const slaConditions = [
    eq(conversationSlaTracking.organizationId, orgId),
    gte(conversationSlaTracking.createdAt, filters.startDate),
    lte(conversationSlaTracking.createdAt, filters.endDate),
  ];

  const prevConvConditions = prevFilters
    ? [
        eq(conversations.organizationId, orgId),
        eq(conversations.state, "published"),
        gte(conversations.createdAt, prevFilters.startDate),
        lte(conversations.createdAt, prevFilters.endDate),
        ...(filters.mailboxId && filters.mailboxId !== "all"
          ? [eq(conversations.mailboxId, filters.mailboxId)]
          : []),
      ]
    : [];

  // Run all overview aggregations concurrently
  const [
    [activePoliciesCount],
    [convAgg],
    [msgAgg],
    [csatAgg],
    [slaAgg],
    dailySeries,
    prevConvRows,
  ] = await Promise.all([
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(slaPolicies)
      .where(
        and(
          eq(slaPolicies.organizationId, orgId),
          eq(slaPolicies.isActive, true)
        )
      ),

    db
      .select({
        totalCreated: sql<number>`COUNT(*)`,
        totalClosed: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.status} = 'closed' THEN 1 ELSE 0 END), 0)`,
        avgFirstResponseSecs: sql<number | null>`AVG(CASE WHEN ${conversations.firstReplyAt} IS NOT NULL THEN (${conversations.firstReplyAt} - ${conversations.createdAt}) / 1000.0 ELSE NULL END)`,
        avgResolutionSecs: sql<number | null>`AVG(CASE WHEN ${conversations.closedAt} IS NOT NULL THEN (${conversations.closedAt} - ${conversations.createdAt}) / 1000.0 ELSE NULL END)`,
        firstContactResolved: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.status} = 'closed' AND ${conversations.threadsCount} <= 2 THEN 1 ELSE 0 END), 0)`,
      })
      .from(conversations)
      .where(and(...convConditions)),

    db
      .select({
        agentReplies: sql<number>`COALESCE(SUM(CASE WHEN ${messages.type} = 'agent_reply' THEN 1 ELSE 0 END), 0)`,
        customerReplies: sql<number>`COALESCE(SUM(CASE WHEN ${messages.type} = 'customer_reply' THEN 1 ELSE 0 END), 0)`,
      })
      .from(messages)
      .where(and(...msgConditions)),

    db
      .select({
        totalResponses: sql<number>`COUNT(*)`,
        avgRating: sql<number | null>`ROUND(AVG(${csatResponses.rating}), 2)`,
        positiveResponses: sql<number>`COALESCE(SUM(CASE WHEN ${csatResponses.rating} >= 4 THEN 1 ELSE 0 END), 0)`,
      })
      .from(csatResponses)
      .where(and(...csatConditions)),

    db
      .select({
        total: sql<number>`COUNT(*)`,
        compliant: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'met' THEN 1 ELSE 0 END), 0)`,
        breached: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'breached' THEN 1 ELSE 0 END), 0)`,
      })
      .from(conversationSlaTracking)
      .where(and(...slaConditions)),

    db
      .select({
        date: sql<string>`strftime('%Y-%m-%d', ${conversations.createdAt} / 1000, 'unixepoch')`,
        newConversations: sql<number>`COUNT(*)`,
        closedConversations: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.status} = 'closed' THEN 1 ELSE 0 END), 0)`,
      })
      .from(conversations)
      .where(and(...convConditions))
      .groupBy(sql`strftime('%Y-%m-%d', ${conversations.createdAt} / 1000, 'unixepoch')`)
      .orderBy(sql`strftime('%Y-%m-%d', ${conversations.createdAt} / 1000, 'unixepoch') ASC`),

    prevFilters
      ? db
          .select({
            totalCreated: sql<number>`COUNT(*)`,
            totalClosed: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.status} = 'closed' THEN 1 ELSE 0 END), 0)`,
            avgFirstResponseSecs: sql<number | null>`AVG(CASE WHEN ${conversations.firstReplyAt} IS NOT NULL THEN (${conversations.firstReplyAt} - ${conversations.createdAt}) / 1000.0 ELSE NULL END)`,
          })
          .from(conversations)
          .where(and(...prevConvConditions))
      : Promise.resolve([]),
  ]);

  const hasActiveSlaPolicies = Number(activePoliciesCount?.count || 0) > 0;

  const csatTotal = Number(csatAgg?.totalResponses || 0);
  const csatScore =
    csatTotal > 0
      ? Math.round(
          (Number(csatAgg?.positiveResponses || 0) / csatTotal) * 100
        )
      : null;

  const slaEligible = hasActiveSlaPolicies ? Number(slaAgg?.total || 0) : 0;
  const slaCompliant = hasActiveSlaPolicies ? Number(slaAgg?.compliant || 0) : 0;
  const slaBreached = hasActiveSlaPolicies ? Number(slaAgg?.breached || 0) : 0;
  const slaComplianceRate =
    hasActiveSlaPolicies && slaEligible > 0
      ? Math.round((slaCompliant / slaEligible) * 100)
      : null;

  const prevConvAgg = prevConvRows[0];
  const prevComparison = prevFilters
    ? {
        totalCreated: Number(prevConvAgg?.totalCreated || 0),
        totalClosed: Number(prevConvAgg?.totalClosed || 0),
        avgFirstResponseSecs: prevConvAgg?.avgFirstResponseSecs
          ? Math.round(Number(prevConvAgg.avgFirstResponseSecs))
          : null,
      }
    : null;

  const totalCreated = Number(convAgg?.totalCreated || 0);
  const totalClosed = Number(convAgg?.totalClosed || 0);
  const agentReplies = Number(msgAgg?.agentReplies || 0);
  const repliesPerConv =
    totalCreated > 0 ? Number((agentReplies / totalCreated).toFixed(1)) : 0;

  const avgFRTSecs = convAgg?.avgFirstResponseSecs
    ? Math.round(Number(convAgg.avgFirstResponseSecs))
    : null;
  const avgResSecs = convAgg?.avgResolutionSecs
    ? Math.round(Number(convAgg.avgResolutionSecs))
    : null;

  return {
    kpis: {
      totalCreated,
      totalClosed,
      agentReplies,
      customerReplies: Number(msgAgg?.customerReplies || 0),
      repliesPerConv,
      avgFirstResponseSecs: avgFRTSecs,
      avgFirstResponseLabel: formatDurationHuman(avgFRTSecs),
      avgResolutionSecs: avgResSecs,
      avgResolutionLabel: formatDurationHuman(avgResSecs),
      firstContactResolutionRate:
        totalClosed > 0
          ? Math.round(
              (Number(convAgg?.firstContactResolved || 0) / totalClosed) * 100
            )
          : null,
      csatScore,
      csatAverage: csatAgg?.avgRating ? Number(csatAgg.avgRating) : null,
      csatResponsesCount: csatTotal,
      hasActiveSlaPolicies,
      slaComplianceRate,
      slaEligible,
      slaCompliant,
      slaBreached,
    },
    dailySeries,
    prevComparison,
  };
}

/**
 * Calculates hourly/day-of-week volume heatmap and channel/tag distributions.
 */
export async function getVolumeReport(orgId: string, filters: ReportFilters) {
  const db = getTenantDb(orgId);

  const baseConditions = [
    eq(conversations.organizationId, orgId),
    eq(conversations.state, "published"),
    gte(conversations.createdAt, filters.startDate),
    lte(conversations.createdAt, filters.endDate),
  ];

  if (filters.mailboxId && filters.mailboxId !== "all") {
    baseConditions.push(eq(conversations.mailboxId, filters.mailboxId));
  }

  // 1-3. Run Heatmap, Status, and Priority distributions in parallel
  const [heatmapRows, statusRows, priorityRows] = await Promise.all([
    db
      .select({
        dayOfWeek: sql<number>`CAST(strftime('%w', ${conversations.createdAt} / 1000, 'unixepoch') AS INTEGER)`,
        hour: sql<number>`CAST(strftime('%H', ${conversations.createdAt} / 1000, 'unixepoch') AS INTEGER)`,
        count: sql<number>`COUNT(*)`,
      })
      .from(conversations)
      .where(and(...baseConditions))
      .groupBy(
        sql`CAST(strftime('%w', ${conversations.createdAt} / 1000, 'unixepoch') AS INTEGER)`,
        sql`CAST(strftime('%H', ${conversations.createdAt} / 1000, 'unixepoch') AS INTEGER)`
      ),

    db
      .select({
        status: conversations.status,
        count: sql<number>`COUNT(*)`,
      })
      .from(conversations)
      .where(and(...baseConditions))
      .groupBy(conversations.status),

    db
      .select({
        priority: conversations.priority,
        count: sql<number>`COUNT(*)`,
      })
      .from(conversations)
      .where(and(...baseConditions))
      .groupBy(conversations.priority),
  ]);

  // Construct 7 x 24 matrix
  const matrix: number[][] = Array.from({ length: 7 }, () => Array(24).fill(0));
  let maxHourlyVolume = 0;

  for (const r of heatmapRows) {
    if (r.dayOfWeek >= 0 && r.dayOfWeek < 7 && r.hour >= 0 && r.hour < 24) {
      matrix[r.dayOfWeek][r.hour] = r.count;
      if (r.count > maxHourlyVolume) maxHourlyVolume = r.count;
    }
  }

  return {
    heatmap: {
      matrix,
      maxHourlyVolume,
      days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    },
    statusDistribution: statusRows,
    priorityDistribution: priorityRows,
  };
}

/**
 * Calculates agent performance scorecards (replies, response time, resolution, CSAT, SLA).
 */
export async function getAgentPerformanceReport(
  orgId: string,
  filters: ReportFilters
) {
  const db = getTenantDb(orgId);

  const convConditions = [
    eq(conversations.organizationId, orgId),
    eq(conversations.state, "published"),
    isNotNull(conversations.assignedUserId),
    gte(conversations.createdAt, filters.startDate),
    lte(conversations.createdAt, filters.endDate),
    ...(filters.mailboxId && filters.mailboxId !== "all"
      ? [eq(conversations.mailboxId, filters.mailboxId)]
      : []),
  ];

  const msgConditions = [
    eq(messages.organizationId, orgId),
    isNotNull(messages.senderUserId),
    eq(messages.type, "agent_reply"),
    gte(messages.createdAt, filters.startDate),
    lte(messages.createdAt, filters.endDate),
    ...(filters.mailboxId && filters.mailboxId !== "all"
      ? [eq(messages.mailboxId, filters.mailboxId)]
      : []),
  ];

  const csatConditions = [
    eq(csatResponses.organizationId, orgId),
    isNotNull(csatResponses.agentUserId),
    gte(csatResponses.createdAt, filters.startDate),
    lte(csatResponses.createdAt, filters.endDate),
    ...(filters.mailboxId && filters.mailboxId !== "all"
      ? [eq(csatResponses.mailboxId, filters.mailboxId)]
      : []),
  ];

  // Fetch policy flag, active agents, and all per-agent grouped metrics in 1 parallel batch (eliminates 4N N+1 loop)
  const [
    [activePoliciesCount],
    agentList,
    convAggRows,
    msgAggRows,
    csatAggRows,
    slaAggRows,
  ] = await Promise.all([
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(slaPolicies)
      .where(
        and(
          eq(slaPolicies.organizationId, orgId),
          eq(slaPolicies.isActive, true)
        )
      ),

    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        image: users.image,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.status, "active"),
          eq(users.isSuperAdmin, false)
        )
      )
      .orderBy(users.name),

    db
      .select({
        agentId: conversations.assignedUserId,
        assignedCount: sql<number>`COUNT(*)`,
        closedCount: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.status} = 'closed' THEN 1 ELSE 0 END), 0)`,
        avgFRTSecs: sql<number | null>`AVG(CASE WHEN ${conversations.firstReplyAt} IS NOT NULL THEN (${conversations.firstReplyAt} - ${conversations.createdAt}) / 1000.0 ELSE NULL END)`,
        avgResSecs: sql<number | null>`AVG(CASE WHEN ${conversations.closedAt} IS NOT NULL THEN (${conversations.closedAt} - ${conversations.createdAt}) / 1000.0 ELSE NULL END)`,
      })
      .from(conversations)
      .where(and(...convConditions))
      .groupBy(conversations.assignedUserId),

    db
      .select({
        agentId: messages.senderUserId,
        repliesSent: sql<number>`COUNT(*)`,
      })
      .from(messages)
      .where(and(...msgConditions))
      .groupBy(messages.senderUserId),

    db
      .select({
        agentId: csatResponses.agentUserId,
        total: sql<number>`COUNT(*)`,
        avgRating: sql<number | null>`ROUND(AVG(${csatResponses.rating}), 2)`,
        positive: sql<number>`COALESCE(SUM(CASE WHEN ${csatResponses.rating} >= 4 THEN 1 ELSE 0 END), 0)`,
      })
      .from(csatResponses)
      .where(and(...csatConditions))
      .groupBy(csatResponses.agentUserId),

    db
      .select({
        agentId: conversations.assignedUserId,
        total: sql<number>`COUNT(*)`,
        met: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'met' THEN 1 ELSE 0 END), 0)`,
      })
      .from(conversationSlaTracking)
      .innerJoin(
        conversations,
        eq(conversationSlaTracking.conversationId, conversations.id)
      )
      .where(
        and(
          eq(conversationSlaTracking.organizationId, orgId),
          ...convConditions
        )
      )
      .groupBy(conversations.assignedUserId),
  ]);

  const hasActiveSlaPolicies = Number(activePoliciesCount?.count || 0) > 0;
  const convMap = new Map(convAggRows.map((r) => [r.agentId, r]));
  const msgMap = new Map(msgAggRows.map((r) => [r.agentId, r]));
  const csatMap = new Map(csatAggRows.map((r) => [r.agentId, r]));
  const slaMap = new Map(slaAggRows.map((r) => [r.agentId, r]));

  const agentStats = agentList.map((agent) => {
    const convAgg = convMap.get(agent.id);
    const msgAgg = msgMap.get(agent.id);
    const csatAgg = csatMap.get(agent.id);
    const slaAgg = slaMap.get(agent.id);

    const csatTotal = Number(csatAgg?.total || 0);
    const csatPositive = Number(csatAgg?.positive || 0);
    const csatScore =
      csatTotal > 0 ? Math.round((csatPositive / csatTotal) * 100) : null;

    let slaMetRate: number | null = null;
    if (hasActiveSlaPolicies && slaAgg) {
      const totalSla = Number(slaAgg.total || 0);
      if (totalSla > 0) {
        slaMetRate = Math.round((Number(slaAgg.met || 0) / totalSla) * 100);
      }
    }

    const frt = convAgg?.avgFRTSecs ? Math.round(Number(convAgg.avgFRTSecs)) : null;
    const res = convAgg?.avgResSecs ? Math.round(Number(convAgg.avgResSecs)) : null;

    return {
      agent,
      assignedCount: Number(convAgg?.assignedCount || 0),
      closedCount: Number(convAgg?.closedCount || 0),
      repliesSent: Number(msgAgg?.repliesSent || 0),
      avgFirstResponseSecs: frt,
      avgFirstResponseLabel: formatDurationHuman(frt),
      avgResolutionSecs: res,
      avgResolutionLabel: formatDurationHuman(res),
      csatScore,
      csatAverage: csatAgg?.avgRating ? Number(csatAgg.avgRating) : null,
      csatResponsesCount: csatTotal,
      slaMetRate, // null if !hasActiveSlaPolicies or no tracked conversations
    };
  });

  // Sort by highest replies sent descending
  agentStats.sort((a, b) => b.repliesSent - a.repliesSent);

  return {
    agents: agentStats,
    hasActiveSlaPolicies,
  };
}

/**
 * Calculates comparative metrics per connected mailbox.
 */
export async function getMailboxComparisonReport(
  orgId: string,
  filters: ReportFilters
) {
  const db = getTenantDb(orgId);

  const [
    [activePoliciesCount],
    mbList,
    convAggRows,
    csatAggRows,
    slaAggRows,
  ] = await Promise.all([
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(slaPolicies)
      .where(
        and(
          eq(slaPolicies.organizationId, orgId),
          eq(slaPolicies.isActive, true)
        )
      ),

    db
      .select()
      .from(mailboxes)
      .where(eq(mailboxes.organizationId, orgId))
      .orderBy(mailboxes.name),

    db
      .select({
        mailboxId: conversations.mailboxId,
        total: sql<number>`COUNT(*)`,
        open: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.status} IN ('open', 'pending') THEN 1 ELSE 0 END), 0)`,
        closed: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.status} = 'closed' THEN 1 ELSE 0 END), 0)`,
        avgFRTSecs: sql<number | null>`AVG(CASE WHEN ${conversations.firstReplyAt} IS NOT NULL THEN (${conversations.firstReplyAt} - ${conversations.createdAt}) / 1000.0 ELSE NULL END)`,
        avgResSecs: sql<number | null>`AVG(CASE WHEN ${conversations.closedAt} IS NOT NULL THEN (${conversations.closedAt} - ${conversations.createdAt}) / 1000.0 ELSE NULL END)`,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, orgId),
          eq(conversations.state, "published"),
          gte(conversations.createdAt, filters.startDate),
          lte(conversations.createdAt, filters.endDate)
        )
      )
      .groupBy(conversations.mailboxId),

    db
      .select({
        mailboxId: csatResponses.mailboxId,
        total: sql<number>`COUNT(*)`,
        positive: sql<number>`COALESCE(SUM(CASE WHEN ${csatResponses.rating} >= 4 THEN 1 ELSE 0 END), 0)`,
        avgRating: sql<number | null>`ROUND(AVG(${csatResponses.rating}), 2)`,
      })
      .from(csatResponses)
      .where(
        and(
          eq(csatResponses.organizationId, orgId),
          gte(csatResponses.createdAt, filters.startDate),
          lte(csatResponses.createdAt, filters.endDate)
        )
      )
      .groupBy(csatResponses.mailboxId),

    db
      .select({
        mailboxId: conversations.mailboxId,
        total: sql<number>`COUNT(*)`,
        met: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'met' THEN 1 ELSE 0 END), 0)`,
      })
      .from(conversationSlaTracking)
      .innerJoin(
        conversations,
        eq(conversationSlaTracking.conversationId, conversations.id)
      )
      .where(
        and(
          eq(conversationSlaTracking.organizationId, orgId),
          gte(conversationSlaTracking.createdAt, filters.startDate),
          lte(conversationSlaTracking.createdAt, filters.endDate)
        )
      )
      .groupBy(conversations.mailboxId),
  ]);

  const hasActiveSlaPolicies = Number(activePoliciesCount?.count || 0) > 0;
  const convMap = new Map(convAggRows.map((r) => [r.mailboxId, r]));
  const csatMap = new Map(csatAggRows.map((r) => [r.mailboxId, r]));
  const slaMap = new Map(slaAggRows.map((r) => [r.mailboxId, r]));

  const results = mbList.map((mb) => {
    const convAgg = convMap.get(mb.id);
    const csatAgg = csatMap.get(mb.id);
    const slaAgg = slaMap.get(mb.id);

    const csatTotal = Number(csatAgg?.total || 0);
    const csatScore =
      csatTotal > 0
        ? Math.round(
            (Number(csatAgg?.positive || 0) / csatTotal) * 100
          )
        : null;

    let slaComplianceRate: number | null = null;
    if (hasActiveSlaPolicies && slaAgg) {
      const totalSla = Number(slaAgg.total || 0);
      if (totalSla > 0) {
        slaComplianceRate = Math.round(
          (Number(slaAgg.met || 0) / totalSla) * 100
        );
      }
    }

    const frt = convAgg?.avgFRTSecs ? Math.round(Number(convAgg.avgFRTSecs)) : null;
    const res = convAgg?.avgResSecs ? Math.round(Number(convAgg.avgResSecs)) : null;

    return {
      mailbox: {
        id: mb.id,
        name: mb.name,
        email: mb.email,
        status: mb.isActive ? "connected" : "inactive",
      },
      totalConversations: Number(convAgg?.total || 0),
      openBacklog: Number(convAgg?.open || 0),
      closedCount: Number(convAgg?.closed || 0),
      avgFirstResponseLabel: formatDurationHuman(frt),
      avgResolutionLabel: formatDurationHuman(res),
      csatScore,
      csatResponsesCount: csatTotal,
      slaComplianceRate, // null if !hasActiveSlaPolicies
    };
  });

  return {
    mailboxes: results,
    hasActiveSlaPolicies,
  };
}

/**
 * Calculates SLA compliance details. If no active policies exist, returns an explicit inactive state.
 */
export async function getSlaComplianceReport(
  orgId: string,
  filters: ReportFilters
) {
  const db = getTenantDb(orgId);

  const slaConditions = [
    eq(conversationSlaTracking.organizationId, orgId),
    gte(conversationSlaTracking.createdAt, filters.startDate),
    lte(conversationSlaTracking.createdAt, filters.endDate),
  ];

  const [activePolicies, [agg], priorityRows] = await Promise.all([
    db
      .select()
      .from(slaPolicies)
      .where(
        and(
          eq(slaPolicies.organizationId, orgId),
          eq(slaPolicies.isActive, true)
        )
      ),
    db
      .select({
        total: sql<number>`COUNT(*)`,
        met: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'met' THEN 1 ELSE 0 END), 0)`,
        atRisk: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'at_risk' THEN 1 ELSE 0 END), 0)`,
        breached: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'breached' THEN 1 ELSE 0 END), 0)`,
        onTrack: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'on_track' THEN 1 ELSE 0 END), 0)`,
      })
      .from(conversationSlaTracking)
      .where(and(...slaConditions)),
    db
      .select({
        priority: conversations.priority,
        total: sql<number>`COUNT(*)`,
        met: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'met' THEN 1 ELSE 0 END), 0)`,
        breached: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'breached' THEN 1 ELSE 0 END), 0)`,
      })
      .from(conversationSlaTracking)
      .innerJoin(
        conversations,
        eq(conversationSlaTracking.conversationId, conversations.id)
      )
      .where(and(...slaConditions))
      .groupBy(conversations.priority),
  ]);

  if (activePolicies.length === 0) {
    return {
      hasActiveSlaPolicies: false,
      complianceRate: null,
      totalTracked: 0,
      metCount: 0,
      atRiskCount: 0,
      breachedCount: 0,
      byPriority: [],
      message: "No active SLA policies configured in this organization.",
    };
  }

  const totalTracked = Number(agg?.total || 0);
  const metCount = Number(agg?.met || 0);
  const complianceRate =
    totalTracked > 0 ? Math.round((metCount / totalTracked) * 100) : null;

  return {
    hasActiveSlaPolicies: true,
    complianceRate,
    totalTracked,
    metCount,
    atRiskCount: Number(agg?.atRisk || 0),
    breachedCount: Number(agg?.breached || 0),
    onTrackCount: Number(agg?.onTrack || 0),
    byPriority: priorityRows.map((r) => ({
      priority: r.priority,
      total: r.total,
      met: r.met,
      breached: r.breached,
      rate: r.total > 0 ? Math.round((r.met / r.total) * 100) : 0,
    })),
  };
}

/**
 * Calculates CSAT survey metrics and returns recent customer feedback stream.
 */
export async function getCsatReport(orgId: string, filters: ReportFilters) {
  const db = getTenantDb(orgId);

  const csatConditions = [
    eq(csatResponses.organizationId, orgId),
    gte(csatResponses.createdAt, filters.startDate),
    lte(csatResponses.createdAt, filters.endDate),
  ];

  if (filters.mailboxId && filters.mailboxId !== "all") {
    csatConditions.push(eq(csatResponses.mailboxId, filters.mailboxId));
  }

  // 1 & 2. Run Overall CSAT Aggregations and Feedback Stream in parallel
  const [[agg], feedbackRows] = await Promise.all([
    db
      .select({
        total: sql<number>`COUNT(*)`,
        positive: sql<number>`COALESCE(SUM(CASE WHEN ${csatResponses.rating} >= 4 THEN 1 ELSE 0 END), 0)`,
        avgRating: sql<number | null>`ROUND(AVG(${csatResponses.rating}), 2)`,
        star5: sql<number>`COALESCE(SUM(CASE WHEN ${csatResponses.rating} = 5 THEN 1 ELSE 0 END), 0)`,
        star4: sql<number>`COALESCE(SUM(CASE WHEN ${csatResponses.rating} = 4 THEN 1 ELSE 0 END), 0)`,
        star3: sql<number>`COALESCE(SUM(CASE WHEN ${csatResponses.rating} = 3 THEN 1 ELSE 0 END), 0)`,
        star2: sql<number>`COALESCE(SUM(CASE WHEN ${csatResponses.rating} = 2 THEN 1 ELSE 0 END), 0)`,
        star1: sql<number>`COALESCE(SUM(CASE WHEN ${csatResponses.rating} = 1 THEN 1 ELSE 0 END), 0)`,
      })
      .from(csatResponses)
      .where(and(...csatConditions)),

    db
      .select({
        id: csatResponses.id,
        rating: csatResponses.rating,
        comment: csatResponses.comment,
        createdAt: csatResponses.createdAt,
        conversationId: csatResponses.conversationId,
        conversationNumber: conversations.number,
        conversationSubject: conversations.subject,
        customerEmail: conversations.customerEmail,
        agentName: users.name,
        agentImage: users.image,
      })
      .from(csatResponses)
      .innerJoin(
        conversations,
        eq(csatResponses.conversationId, conversations.id)
      )
      .leftJoin(users, eq(csatResponses.agentUserId, users.id))
      .where(and(...csatConditions))
      .orderBy(desc(csatResponses.createdAt))
      .limit(30),
  ]);

  const total = Number(agg?.total || 0);
  const csatScore =
    total > 0
      ? Math.round((Number(agg?.positive || 0) / total) * 100)
      : null;

  return {
    score: csatScore,
    averageRating: agg?.avgRating ? Number(agg.avgRating) : null,
    totalResponses: total,
    breakdown: [
      {
        rating: 5,
        label: "Great",
        count: Number(agg?.star5 || 0),
        pct: total > 0 ? Math.round((Number(agg?.star5 || 0) / total) * 100) : 0,
      },
      {
        rating: 4,
        label: "Good",
        count: Number(agg?.star4 || 0),
        pct: total > 0 ? Math.round((Number(agg?.star4 || 0) / total) * 100) : 0,
      },
      {
        rating: 3,
        label: "Okay",
        count: Number(agg?.star3 || 0),
        pct: total > 0 ? Math.round((Number(agg?.star3 || 0) / total) * 100) : 0,
      },
      {
        rating: 2,
        label: "Poor",
        count: Number(agg?.star2 || 0),
        pct: total > 0 ? Math.round((Number(agg?.star2 || 0) / total) * 100) : 0,
      },
      {
        rating: 1,
        label: "Terrible",
        count: Number(agg?.star1 || 0),
        pct: total > 0 ? Math.round((Number(agg?.star1 || 0) / total) * 100) : 0,
      },
    ],
    feedback: feedbackRows,
  };
}

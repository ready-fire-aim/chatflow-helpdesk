import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { conversationDrafts, conversations, conversationSlaTracking, slaPolicies } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { getUserPermittedMailboxIds } from "@/lib/permissions";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    const permittedMailboxIds = await getUserPermittedMailboxIds(session.userId, orgId);
    if (permittedMailboxIds !== null && permittedMailboxIds.length === 0) {
      return NextResponse.json({
        counts: {
          unassigned: 0,
          mine: 0,
          starred: 0,
          drafts: 0,
          needsAttention: 0,
          assigned: 0,
          sent: 0,
          open: 0,
          pending: 0,
          closed: 0,
          spam: 0,
          deleted: 0,
        },
      });
    }

    const mailboxId = request.nextUrl.searchParams.get("mailboxId");

    const baseConditions = [eq(conversations.organizationId, orgId)];
    if (permittedMailboxIds !== null) {
      baseConditions.push(inArray(conversations.mailboxId, permittedMailboxIds));
    }
    if (mailboxId && mailboxId !== "all") {
      baseConditions.push(eq(conversations.mailboxId, mailboxId));
    }

    const draftFilterClause = or(
      eq(conversations.state, "draft"),
      sql`EXISTS (SELECT 1 FROM conversation_drafts cd WHERE cd.organization_id = ${orgId} AND cd.user_id = ${session.userId} AND cd.conversation_id = ${conversations.id})`
    )!;

    // Run folder counts, SLA policy check, and SLA tracking counts in parallel
    const [[agg], [activePolicies], [slaCounts]] = await Promise.all([
      db
        .select({
          unassigned: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.assignedUserId} IS NULL AND (${conversations.lastReplyFrom} IS NULL OR ${conversations.lastReplyFrom} != 'user') AND ${conversations.status} IN ('open', 'pending') AND ${conversations.state} = 'published' THEN 1 ELSE 0 END), 0)`,
          mine: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.assignedUserId} = ${session.userId} AND (${conversations.lastReplyFrom} IS NULL OR ${conversations.lastReplyFrom} != 'user') AND ${conversations.status} IN ('open', 'pending') AND ${conversations.state} = 'published' THEN 1 ELSE 0 END), 0)`,
          starred: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.isStarred} = 1 AND ${conversations.state} = 'published' THEN 1 ELSE 0 END), 0)`,
          drafts: sql<number>`COALESCE(SUM(CASE WHEN ${draftFilterClause} THEN 1 ELSE 0 END), 0)`,
          needsAttention: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.customerWaitingSince} IS NOT NULL AND ${conversations.status} IN ('open', 'pending') AND ${conversations.state} = 'published' THEN 1 ELSE 0 END), 0)`,
          assigned: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.assignedUserId} IS NOT NULL AND (${conversations.lastReplyFrom} IS NULL OR ${conversations.lastReplyFrom} != 'user') AND ${conversations.status} IN ('open', 'pending') AND ${conversations.state} = 'published' THEN 1 ELSE 0 END), 0)`,
          sent: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.lastReplyFrom} = 'user' AND ${conversations.status} IN ('open', 'pending') AND ${conversations.state} = 'published' THEN 1 ELSE 0 END), 0)`,
          open: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.status} = 'open' AND ${conversations.state} = 'published' THEN 1 ELSE 0 END), 0)`,
          pending: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.status} = 'pending' AND ${conversations.state} = 'published' THEN 1 ELSE 0 END), 0)`,
          closed: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.status} = 'closed' AND ${conversations.state} = 'published' THEN 1 ELSE 0 END), 0)`,
          spam: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.status} = 'spam' THEN 1 ELSE 0 END), 0)`,
          deleted: sql<number>`COALESCE(SUM(CASE WHEN ${conversations.state} = 'deleted' THEN 1 ELSE 0 END), 0)`,
        })
        .from(conversations)
        .where(and(...baseConditions)),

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
          atRisk: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'at_risk' THEN 1 ELSE 0 END), 0)`,
          breached: sql<number>`COALESCE(SUM(CASE WHEN ${conversationSlaTracking.status} = 'breached' THEN 1 ELSE 0 END), 0)`,
        })
        .from(conversationSlaTracking)
        .where(eq(conversationSlaTracking.organizationId, orgId)),
    ]);

    const hasActiveSlaPolicies = Number(activePolicies?.count || 0) > 0;
    const slaAtRisk = hasActiveSlaPolicies ? Number(slaCounts?.atRisk || 0) : 0;
    const slaBreached = hasActiveSlaPolicies ? Number(slaCounts?.breached || 0) : 0;

    return NextResponse.json({
      counts: {
        unassigned: Number(agg?.unassigned || 0),
        mine: Number(agg?.mine || 0),
        starred: Number(agg?.starred || 0),
        drafts: Number(agg?.drafts || 0),
        needsAttention: Number(agg?.needsAttention || 0),
        assigned: Number(agg?.assigned || 0),
        sent: Number(agg?.sent || 0),
        open: Number(agg?.open || 0),
        pending: Number(agg?.pending || 0),
        closed: Number(agg?.closed || 0),
        spam: Number(agg?.spam || 0),
        deleted: Number(agg?.deleted || 0),
        slaAtRisk,
        slaBreached,
        hasActiveSlaPolicies,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load folder counts.",
      },
      { status: 500 }
    );
  }
}

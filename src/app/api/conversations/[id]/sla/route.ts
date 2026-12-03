import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { conversationSlaTracking, slaEvents, slaPolicies } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { calculateSlaStatus } from "@/lib/sla/calculator";
import { assignSlaPolicyToConversation } from "@/lib/sla/lifecycle";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id: conversationId } = await context.params;
    const orgId = session.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Organization required." }, { status: 400 });
    }

    const db = getTenantDb(orgId);

    // If no active SLA policies exist in the organization, return null
    const [activePolicies] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(slaPolicies)
      .where(
        and(
          eq(slaPolicies.organizationId, orgId),
          eq(slaPolicies.isActive, true)
        )
      );

    if (Number(activePolicies?.count || 0) === 0) {
      return NextResponse.json({ tracking: null, events: [], calculated: null });
    }

    const [existingTracking] = await db
      .select()
      .from(conversationSlaTracking)
      .where(
        and(
          eq(conversationSlaTracking.organizationId, orgId),
          eq(conversationSlaTracking.conversationId, conversationId)
        )
      )
      .limit(1);

    let tracking: (typeof conversationSlaTracking.$inferSelect) | null =
      existingTracking ?? null;

    // If tracking hasn't been initialized yet, auto-assign
    if (!tracking) {
      tracking = await assignSlaPolicyToConversation(conversationId, orgId);
    }

    if (!tracking) {
      return NextResponse.json({ tracking: null, events: [], calculated: null });
    }

    const calculated = calculateSlaStatus(tracking, new Date());

    const events = await db
      .select()
      .from(slaEvents)
      .where(
        and(
          eq(slaEvents.organizationId, orgId),
          eq(slaEvents.conversationId, conversationId)
        )
      )
      .orderBy(desc(slaEvents.createdAt))
      .limit(20);

    return NextResponse.json({
      tracking,
      calculated,
      events,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load SLA details.",
      },
      { status: 500 }
    );
  }
}

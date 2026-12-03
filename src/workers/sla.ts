import { and, eq, inArray, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { conversationSlaTracking, slaEvents, slaPolicies } from "@/db/schema";
import { calculateSlaStatus } from "@/lib/sla/calculator";
import { emitDomainEvent } from "@/lib/events/outbox";

export interface SlaMonitorJobPayload {
  organizationId: string;
  conversationId?: string;
}

/**
 * Worker processor for QUEUE_NAMES.SLA_MONITOR.
 * Evaluates active SLA tracking records, triggers transitions to At-Risk and Breached,
 * and emits domain events for Phase 9 automation escalation rules.
 */
export async function processSlaMonitorJob(payload: SlaMonitorJobPayload) {
  const { organizationId, conversationId } = payload;
  if (!organizationId) {
    return { evaluated: 0, atRiskCount: 0, breachedCount: 0 };
  }

  const db = getTenantDb(organizationId);

  // Skip monitoring if organization has no active SLA policies
  const [activePolicyCount] = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(slaPolicies)
    .where(
      and(
        eq(slaPolicies.organizationId, organizationId),
        eq(slaPolicies.isActive, true)
      )
    );

  if (Number(activePolicyCount?.count || 0) === 0) {
    return { evaluated: 0, atRiskCount: 0, breachedCount: 0 };
  }

  const now = new Date();

  // Query records that need active monitoring
  const queryConditions = [
    eq(conversationSlaTracking.organizationId, organizationId),
    inArray(conversationSlaTracking.status, ["on_track", "at_risk"]),
  ];

  if (conversationId) {
    queryConditions.push(eq(conversationSlaTracking.conversationId, conversationId));
  }

  const records = await db
    .select()
    .from(conversationSlaTracking)
    .where(and(...queryConditions));

  let atRiskCount = 0;
  let breachedCount = 0;

  for (const record of records) {
    const evalResult = calculateSlaStatus(record, now);

    // Transition from on_track -> at_risk
    if (evalResult.status === "at_risk" && record.status === "on_track") {
      await db
        .update(conversationSlaTracking)
        .set({
          status: "at_risk",
          escalationLevel: "75_pct",
          updatedAt: now,
        })
        .where(eq(conversationSlaTracking.id, record.id));

      await db.insert(slaEvents).values({
        organizationId,
        conversationId: record.conversationId,
        slaTrackingId: record.id,
        eventType: "at_risk",
        targetType: evalResult.activeTarget,
        details: {
          remainingMinutes: evalResult.remainingMinutes,
          percentElapsed: evalResult.percentElapsed,
          dueAt: evalResult.dueAt?.toISOString(),
        },
      });

      await emitDomainEvent(db, {
        organizationId,
        eventType: "sla.at_risk",
        conversationId: record.conversationId,
        actorType: "sla",
        payload: {
          conversationId: record.conversationId,
          slaTrackingId: record.id,
          activeTarget: evalResult.activeTarget,
          remainingMinutes: evalResult.remainingMinutes,
          percentElapsed: evalResult.percentElapsed,
        },
      });

      atRiskCount++;
    }

    // Transition to breached
    if (evalResult.status === "breached" && record.status !== "breached") {
      const breachUpdates: Partial<typeof conversationSlaTracking.$inferInsert> = {
        status: "breached",
        escalationLevel: "100_breach",
        breachedAt: now,
        updatedAt: now,
      };

      if (evalResult.activeTarget === "first_response") {
        breachUpdates.firstResponseBreached = true;
      } else if (evalResult.activeTarget === "next_response") {
        breachUpdates.nextResponseBreached = true;
      } else if (evalResult.activeTarget === "resolution") {
        breachUpdates.resolutionBreached = true;
      }

      await db
        .update(conversationSlaTracking)
        .set(breachUpdates)
        .where(eq(conversationSlaTracking.id, record.id));

      await db.insert(slaEvents).values({
        organizationId,
        conversationId: record.conversationId,
        slaTrackingId: record.id,
        eventType: "breached",
        targetType: evalResult.activeTarget,
        details: {
          breachedAt: now.toISOString(),
          activeTarget: evalResult.activeTarget,
          dueAt: evalResult.dueAt?.toISOString(),
        },
      });

      await emitDomainEvent(db, {
        organizationId,
        eventType: "sla.breached",
        conversationId: record.conversationId,
        actorType: "sla",
        payload: {
          conversationId: record.conversationId,
          slaTrackingId: record.id,
          activeTarget: evalResult.activeTarget,
          breachedAt: now.toISOString(),
        },
      });

      breachedCount++;
    }
  }

  return {
    evaluated: records.length,
    atRiskCount,
    breachedCount,
  };
}

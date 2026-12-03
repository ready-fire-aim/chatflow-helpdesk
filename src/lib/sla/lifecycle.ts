import { and, asc, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  businessHolidays,
  businessHourIntervals,
  businessHours,
  conversationSlaTracking,
  conversations,
  slaConditions,
  slaEvents,
  slaPolicies,
  slaTargets,
} from "@/db/schema";
import {
  calculateSlaStatus,
  calculateTargetDueDate,
  handleStatusChangePauseResume,
  type BusinessHoliday,
  type BusinessInterval,
} from "./calculator";

/**
 * Assigns the best matching SLA policy to a conversation and initializes tracking.
 * If no active policies exist for the organization, returns null (no SLA applied).
 */
export async function assignSlaPolicyToConversation(
  conversationId: string,
  organizationId: string,
  explicitPolicyId?: string
) {
  const db = getTenantDb(organizationId);

  // Check if tracking already exists
  const [existing] = await db
    .select()
    .from(conversationSlaTracking)
    .where(
      and(
        eq(conversationSlaTracking.organizationId, organizationId),
        eq(conversationSlaTracking.conversationId, conversationId)
      )
    )
    .limit(1);

  if (existing) {
    return existing;
  }

  // Fetch conversation details
  const [conv] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.organizationId, organizationId),
        eq(conversations.id, conversationId)
      )
    )
    .limit(1);

  if (!conv) {
    return null;
  }

  // Fetch active policies in priority order
  const policies = await db
    .select()
    .from(slaPolicies)
    .where(
      and(
        eq(slaPolicies.organizationId, organizationId),
        eq(slaPolicies.isActive, true)
      )
    )
    .orderBy(asc(slaPolicies.priorityOrder));

  if (policies.length === 0) {
    return null;
  }

  // Find matching policy or explicit policy
  let matchedPolicy = explicitPolicyId
    ? policies.find((p) => p.id === explicitPolicyId)
    : null;

  if (!matchedPolicy) {
    for (const policy of policies) {
      // Check conditions
      const conditions = await db
        .select()
        .from(slaConditions)
        .where(
          and(
            eq(slaConditions.organizationId, organizationId),
            eq(slaConditions.slaPolicyId, policy.id)
          )
        );

      if (conditions.length === 0) {
        // Default policy without conditions matches any conversation
        matchedPolicy = policy;
        break;
      }

      let allConditionsPass = true;
      for (const cond of conditions) {
        if (cond.field === "mailbox_id") {
          const val = String(cond.value || "");
          if (cond.operator === "equals" && conv.mailboxId !== val) allConditionsPass = false;
          if (cond.operator === "not_equals" && conv.mailboxId === val) allConditionsPass = false;
        } else if (cond.field === "priority") {
          const val = String(cond.value || "");
          if (cond.operator === "equals" && conv.priority !== val) allConditionsPass = false;
        }
      }

      if (allConditionsPass) {
        matchedPolicy = policy;
        break;
      }
    }
  }

  // Fallback to first active policy
  if (!matchedPolicy && policies.length > 0) {
    matchedPolicy = policies[0];
  }

  if (!matchedPolicy) {
    return null;
  }

  // Fetch targets for this policy
  const targets = await db
    .select()
    .from(slaTargets)
    .where(
      and(
        eq(slaTargets.organizationId, organizationId),
        eq(slaTargets.slaPolicyId, matchedPolicy.id)
      )
    );

  // Match target by conversation priority ('low', 'normal', 'high', 'urgent')
  const convPriority = (conv.priority || "normal").toLowerCase();
  const matchedTarget =
    targets.find((t) => t.priority.toLowerCase() === convPriority) ||
    targets.find((t) => t.priority.toLowerCase() === "normal") ||
    targets[0] || {
      firstResponseMinutes: 240,
      nextResponseMinutes: 240,
      resolutionMinutes: 1440,
      useBusinessHours: true,
    };

  // Fetch business hours calendar
  let intervals: BusinessInterval[] = [];
  let holidays: BusinessHoliday[] = [];
  let timezone = "UTC";
  let is24x7 = false;

  if (matchedPolicy.businessHoursId) {
    const [calendar] = await db
      .select()
      .from(businessHours)
      .where(
        and(
          eq(businessHours.organizationId, organizationId),
          eq(businessHours.id, matchedPolicy.businessHoursId)
        )
      )
      .limit(1);

    if (calendar) {
      timezone = calendar.timezone || "UTC";
      is24x7 = calendar.is24x7;

      const rawIntervals = await db
        .select()
        .from(businessHourIntervals)
        .where(
          and(
            eq(businessHourIntervals.organizationId, organizationId),
            eq(businessHourIntervals.businessHoursId, calendar.id)
          )
        );
      intervals = rawIntervals.map((i) => ({
        dayOfWeek: i.dayOfWeek,
        startTime: i.startTime,
        endTime: i.endTime,
        isWorkingDay: i.isWorkingDay,
      }));

      const rawHolidays = await db
        .select()
        .from(businessHolidays)
        .where(
          and(
            eq(businessHolidays.organizationId, organizationId),
            eq(businessHolidays.businessHoursId, calendar.id)
          )
        );
      holidays = rawHolidays.map((h) => ({
        holidayDate: h.holidayDate,
        isRecurringAnnually: h.isRecurringAnnually,
      }));
    }
  }

  const startTime = conv.createdAt || new Date();
  const firstResponseDueAt = calculateTargetDueDate(
    startTime,
    matchedTarget.firstResponseMinutes,
    intervals,
    holidays,
    timezone,
    !matchedTarget.useBusinessHours || is24x7
  );

  const resolutionDueAt = calculateTargetDueDate(
    startTime,
    matchedTarget.resolutionMinutes,
    intervals,
    holidays,
    timezone,
    !matchedTarget.useBusinessHours || is24x7
  );

  const policySnapshot = {
    policyName: matchedPolicy.name,
    firstResponseMinutes: matchedTarget.firstResponseMinutes,
    nextResponseMinutes: matchedTarget.nextResponseMinutes,
    resolutionMinutes: matchedTarget.resolutionMinutes,
    useBusinessHours: matchedTarget.useBusinessHours,
    timezone,
  };

  const isPaused = conv.status === "pending";

  const [newTracking] = await db
    .insert(conversationSlaTracking)
    .values({
      organizationId,
      conversationId: conv.id,
      slaPolicyId: matchedPolicy.id,
      slaPolicyVersion: matchedPolicy.version || 1,
      policySnapshot,
      firstResponseDueAt,
      resolutionDueAt,
      status: "on_track",
      pausedAt: isPaused ? new Date() : null,
      accumulatedPauseSeconds: 0,
    })
    .returning();

  // Audit event
  await db.insert(slaEvents).values({
    organizationId,
    conversationId: conv.id,
    slaTrackingId: newTracking.id,
    eventType: "started",
    targetType: "first_response",
    details: {
      policyName: matchedPolicy.name,
      firstResponseDueAt: firstResponseDueAt.toISOString(),
      resolutionDueAt: resolutionDueAt.toISOString(),
    },
  });

  return newTracking;
}

/**
 * Marks First Response SLA target as met when an agent replies.
 */
export async function recordFirstResponseMet(
  conversationId: string,
  organizationId: string,
  metAt: Date = new Date()
) {
  const db = getTenantDb(organizationId);

  const [tracking] = await db
    .select()
    .from(conversationSlaTracking)
    .where(
      and(
        eq(conversationSlaTracking.organizationId, organizationId),
        eq(conversationSlaTracking.conversationId, conversationId)
      )
    )
    .limit(1);

  if (!tracking || tracking.firstResponseMetAt) {
    return tracking;
  }

  const breached = tracking.firstResponseDueAt
    ? metAt.getTime() > tracking.firstResponseDueAt.getTime()
    : false;

  const currentStatus = calculateSlaStatus(
    {
      ...tracking,
      firstResponseMetAt: metAt,
      firstResponseBreached: breached,
    },
    metAt
  );

  const [updated] = await db
    .update(conversationSlaTracking)
    .set({
      firstResponseMetAt: metAt,
      firstResponseBreached: breached,
      status: currentStatus.status,
      updatedAt: new Date(),
    })
    .where(eq(conversationSlaTracking.id, tracking.id))
    .returning();

  await db.insert(slaEvents).values({
    organizationId,
    conversationId,
    slaTrackingId: tracking.id,
    eventType: "met",
    targetType: "first_response",
    details: { metAt: metAt.toISOString(), breached },
  });

  return updated;
}

/**
 * Re-evaluates next response deadline when a customer responds back on a ticket.
 */
export async function recordNextResponseRequired(
  conversationId: string,
  organizationId: string,
  customerReplyAt: Date = new Date()
) {
  const db = getTenantDb(organizationId);

  const [tracking] = await db
    .select()
    .from(conversationSlaTracking)
    .where(
      and(
        eq(conversationSlaTracking.organizationId, organizationId),
        eq(conversationSlaTracking.conversationId, conversationId)
      )
    )
    .limit(1);

  if (!tracking) {
    // If not tracking yet, initialize
    return assignSlaPolicyToConversation(conversationId, organizationId);
  }

  const snapshot = tracking.policySnapshot;
  const nextMin = snapshot.nextResponseMinutes || 240;

  const nextDue = calculateTargetDueDate(
    customerReplyAt,
    nextMin,
    [],
    [],
    snapshot.timezone || "UTC",
    !snapshot.useBusinessHours
  );

  const [updated] = await db
    .update(conversationSlaTracking)
    .set({
      nextResponseDueAt: nextDue,
      nextResponseBreached: false,
      status: "on_track",
      updatedAt: new Date(),
    })
    .where(eq(conversationSlaTracking.id, tracking.id))
    .returning();

  await db.insert(slaEvents).values({
    organizationId,
    conversationId,
    slaTrackingId: tracking.id,
    eventType: "started",
    targetType: "next_response",
    details: { nextResponseDueAt: nextDue.toISOString() },
  });

  return updated;
}

/**
 * Marks Resolution SLA target as met when conversation is closed.
 */
export async function recordResolutionMet(
  conversationId: string,
  organizationId: string,
  resolvedAt: Date = new Date()
) {
  const db = getTenantDb(organizationId);

  const [tracking] = await db
    .select()
    .from(conversationSlaTracking)
    .where(
      and(
        eq(conversationSlaTracking.organizationId, organizationId),
        eq(conversationSlaTracking.conversationId, conversationId)
      )
    )
    .limit(1);

  if (!tracking || tracking.resolutionMetAt) {
    return tracking;
  }

  const breached = tracking.resolutionDueAt
    ? resolvedAt.getTime() > tracking.resolutionDueAt.getTime()
    : false;

  const [updated] = await db
    .update(conversationSlaTracking)
    .set({
      resolutionMetAt: resolvedAt,
      resolutionBreached: breached,
      status: "met",
      updatedAt: new Date(),
    })
    .where(eq(conversationSlaTracking.id, tracking.id))
    .returning();

  await db.insert(slaEvents).values({
    organizationId,
    conversationId,
    slaTrackingId: tracking.id,
    eventType: "met",
    targetType: "resolution",
    details: { resolvedAt: resolvedAt.toISOString(), breached },
  });

  return updated;
}

/**
 * Handles status changes (pausing on Pending and resuming on Open).
 */
export async function recordStatusChange(
  conversationId: string,
  organizationId: string,
  newStatus: string,
  now: Date = new Date()
) {
  const db = getTenantDb(organizationId);

  const [tracking] = await db
    .select()
    .from(conversationSlaTracking)
    .where(
      and(
        eq(conversationSlaTracking.organizationId, organizationId),
        eq(conversationSlaTracking.conversationId, conversationId)
      )
    )
    .limit(1);

  if (!tracking) {
    return null;
  }

  if (newStatus === "closed") {
    return recordResolutionMet(conversationId, organizationId, now);
  }

  const pauseResume = handleStatusChangePauseResume(tracking, newStatus, now);
  const statusEval = calculateSlaStatus(
    {
      ...tracking,
      ...pauseResume,
    },
    now
  );

  const [updated] = await db
    .update(conversationSlaTracking)
    .set({
      pausedAt: pauseResume.pausedAt,
      accumulatedPauseSeconds: pauseResume.accumulatedPauseSeconds,
      firstResponseDueAt: pauseResume.firstResponseDueAt,
      nextResponseDueAt: pauseResume.nextResponseDueAt,
      resolutionDueAt: pauseResume.resolutionDueAt,
      status: statusEval.status,
      updatedAt: new Date(),
    })
    .where(eq(conversationSlaTracking.id, tracking.id))
    .returning();

  if (newStatus === "pending") {
    await db.insert(slaEvents).values({
      organizationId,
      conversationId,
      slaTrackingId: tracking.id,
      eventType: "paused",
      details: { pausedAt: now.toISOString() },
    });
  } else if (tracking.pausedAt) {
    await db.insert(slaEvents).values({
      organizationId,
      conversationId,
      slaTrackingId: tracking.id,
      eventType: "resumed",
      details: { resumedAt: now.toISOString() },
    });
  }

  return updated;
}

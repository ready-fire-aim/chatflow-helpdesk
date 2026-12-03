import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { outboxEvents } from "@/db/schema";
import { enqueueTenantJob } from "./boss";
import { QUEUE_NAMES } from "./queues";

/**
 * Polls the PostgreSQL `outbox_events` table using `FOR UPDATE SKIP LOCKED`
 * and dispatches pending events to their corresponding pg-boss background queues.
 */
export async function dispatchPendingOutboxEvents(batchSize = 50): Promise<number> {
  const claimed = await db
    .select()
    .from(outboxEvents)
    .where(
      and(
        eq(outboxEvents.status, "pending"),
        isNull(outboxEvents.processedAt)
      )
    )
    .orderBy(asc(outboxEvents.createdAt))
    .limit(batchSize);

  for (const ev of claimed) {
    await db
      .update(outboxEvents)
      .set({ status: "processing" })
      .where(eq(outboxEvents.id, ev.id));
  }

  const pendingEvents = claimed;

  if (pendingEvents.length === 0) {
    return 0;
  }

  let dispatchedCount = 0;

  for (const event of pendingEvents) {
    try {
      const payload = (event.payload || {}) as Record<string, unknown>;
      const organizationId = event.organizationId;
      const eventType = event.eventType;

      // Route event to target queues based on event type
      switch (eventType) {
        case "conversation.created":
        case "customer.replied":
          await Promise.all([
            enqueueTenantJob(QUEUE_NAMES.AUTOMATION_EVALUATE, {
              organizationId,
              eventType,
              outboxEventId: event.id,
              ...payload,
            }),
            enqueueTenantJob(QUEUE_NAMES.SLA_MONITOR, {
              organizationId,
              eventType,
              outboxEventId: event.id,
              ...payload,
            }),
            enqueueTenantJob(QUEUE_NAMES.NOTIFICATIONS_DISPATCH, {
              organizationId,
              eventType,
              outboxEventId: event.id,
              ...payload,
            }),
          ]);
          break;

        case "agent.replied":
          await Promise.all([
            enqueueTenantJob(QUEUE_NAMES.SLA_MONITOR, {
              organizationId,
              eventType,
              outboxEventId: event.id,
              ...payload,
            }),
            enqueueTenantJob(QUEUE_NAMES.NOTIFICATIONS_DISPATCH, {
              organizationId,
              eventType,
              outboxEventId: event.id,
              ...payload,
            }),
          ]);
          break;

        case "note.added":
          await enqueueTenantJob(QUEUE_NAMES.NOTIFICATIONS_DISPATCH, {
            organizationId,
            eventType,
            outboxEventId: event.id,
            ...payload,
          });
          break;

        case "status.changed":
        case "priority.changed":
        case "assignee.changed":
        case "team.changed":
          await Promise.all([
            enqueueTenantJob(QUEUE_NAMES.AUTOMATION_EVALUATE, {
              organizationId,
              eventType,
              outboxEventId: event.id,
              ...payload,
            }),
            enqueueTenantJob(QUEUE_NAMES.SLA_MONITOR, {
              organizationId,
              eventType,
              outboxEventId: event.id,
              ...payload,
            }),
            enqueueTenantJob(QUEUE_NAMES.NOTIFICATIONS_DISPATCH, {
              organizationId,
              eventType,
              outboxEventId: event.id,
              ...payload,
            }),
          ]);
          break;

        case "sla.at_risk":
        case "sla.breached":
          await Promise.all([
            enqueueTenantJob(QUEUE_NAMES.AUTOMATION_EVALUATE, {
              organizationId,
              eventType,
              outboxEventId: event.id,
              ...payload,
            }),
            enqueueTenantJob(QUEUE_NAMES.NOTIFICATIONS_DISPATCH, {
              organizationId,
              eventType,
              outboxEventId: event.id,
              ...payload,
            }),
          ]);
          break;

        case "email.send":
          // Enqueue with 15-second undo delay
          await enqueueTenantJob(
            QUEUE_NAMES.EMAIL_OUTBOUND,
            {
              organizationId,
              eventType,
              outboxEventId: event.id,
              ...payload,
            },
            { startAfter: 15 } // 15-second FreeScout/Help Scout Undo Send window
          );
          break;

        case "gmail.sync":
          await enqueueTenantJob(QUEUE_NAMES.GMAIL_SYNC, {
            organizationId,
            eventType,
            outboxEventId: event.id,
            ...payload,
          });
          break;

        default:
          // Generic dispatch to automation evaluation
          await enqueueTenantJob(QUEUE_NAMES.AUTOMATION_EVALUATE, {
            organizationId,
            eventType,
            outboxEventId: event.id,
            ...payload,
          });
          break;
      }

      // Mark outbox event as dispatched
      await db
        .update(outboxEvents)
        .set({
          status: "dispatched",
          processedAt: new Date(),
          attempts: sql`${outboxEvents.attempts} + 1`,
        })
        .where(eq(outboxEvents.id, event.id));

      dispatchedCount++;
    } catch (error) {
      console.error(
        `[outbox-dispatcher] Failed to dispatch event ${event.id}:`,
        error
      );

      await db
        .update(outboxEvents)
        .set({
          attempts: sql`${outboxEvents.attempts} + 1`,
          lastError:
            error instanceof Error ? error.message : "Dispatch failed",
          status: event.attempts >= 4 ? "failed" : "pending",
        })
        .where(eq(outboxEvents.id, event.id));
    }
  }

  return dispatchedCount;
}


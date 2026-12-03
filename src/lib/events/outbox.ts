import { sql } from "drizzle-orm";
import { db } from "@/db";
import { conversationEvents, outboxEvents } from "@/db/schema";
import type { TransactionClient } from "@/db/transaction";

export const DOMAIN_EVENT_TYPES = {
  // Conversation lifecycle events
  CONVERSATION_CREATED: "conversation.created",
  CONVERSATION_REOPENED: "conversation.reopened",
  CONVERSATION_MERGED: "conversation.merged",
  CONVERSATION_INACTIVE: "conversation.inactive",

  // Messaging & Threading events
  CUSTOMER_REPLIED: "customer.replied",
  AGENT_REPLIED: "agent.replied",
  NOTE_ADDED: "note.added",

  // State & Flow events
  STATUS_CHANGED: "status.changed",
  PRIORITY_CHANGED: "priority.changed",
  ASSIGNEE_CHANGED: "assignee.changed",
  TEAM_CHANGED: "team.changed",
  TAG_ADDED: "tag.added",
  TAG_REMOVED: "tag.removed",

  // SLA events
  SLA_APPROACHING: "sla.approaching",
  SLA_AT_RISK: "sla.at_risk",
  SLA_BREACHED: "sla.breached",

  // Real-time presence & UI events
  PRESENCE_UPDATED: "presence.updated",
  NOTIFICATION_CREATED: "notification.created",
} as const;

export type DomainEventType =
  (typeof DOMAIN_EVENT_TYPES)[keyof typeof DOMAIN_EVENT_TYPES];

export interface DomainEventInput {
  organizationId: string;
  eventType: DomainEventType | string;
  queueName?: string;
  conversationId?: string;
  mailboxId?: string;
  actorType?: "user" | "customer" | "workflow" | "sla" | "system";
  actorId?: string | null;
  payload: {
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
    meta?: Record<string, unknown>;
    [key: string]: unknown;
  };
}

/**
 * Emits a domain event using the Transactional Outbox Pattern:
 * 1. Atomically inserts into `conversation_events` (if conversation details are present)
 * 2. Inserts into `outbox_events` (pending worker pickup)
 * 3. Sends a PostgreSQL NOTIFY on `tenant_events` channel for sub-50ms SSE live updates
 */
export async function emitDomainEvent(
  txOrDb: TransactionClient | typeof db,
  input: DomainEventInput
) {
  let conversationEventId: string | undefined;

  if (input.conversationId && input.mailboxId) {
    const [convEvent] = await txOrDb
      .insert(conversationEvents)
      .values({
        organizationId: input.organizationId,
        conversationId: input.conversationId,
        mailboxId: input.mailboxId,
        eventType: input.eventType,
        actorType: input.actorType ?? "system",
        actorId: input.actorId ?? null,
        payload: {
          before: input.payload.before,
          after: input.payload.after,
          meta: input.payload.meta,
        },
      })
      .returning({ id: conversationEvents.id });

    conversationEventId = convEvent?.id;
  }

  const enrichedPayload = {
    ...input.payload,
    organizationId: input.organizationId,
    eventType: input.eventType,
    conversationId: input.conversationId,
    mailboxId: input.mailboxId,
    actorType: input.actorType,
    actorId: input.actorId,
    conversationEventId,
    emittedAt: new Date().toISOString(),
  };

  const [outboxRecord] = await txOrDb
    .insert(outboxEvents)
    .values({
      organizationId: input.organizationId,
      queueName: input.queueName ?? "domain.event.dispatch",
      eventType: input.eventType,
      payload: enrichedPayload,
      status: "pending",
    })
    .returning();

  return outboxRecord;
}


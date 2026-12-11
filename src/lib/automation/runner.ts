import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db as publicDb, getTenantDb, DbClient } from "@/db";
import {
  workflows,
  workflowConditions,
  workflowActions,
  workflowExecutions,
  workflowExecutionLogs,
  conversations,
  messages,
  customers,
  conversationTags,
  tags,
} from "@/db/schema";
import {
  evaluateConditionTree,
  ConversationEvaluationContext,
  ConditionRule,
} from "./condition-evaluator";
import {
  executeWorkflowAction,
  ActionDefinition,
  ActionResult,
} from "./action-executor";
import { enqueueTenantJob } from "@/workers/boss";
import { QUEUE_NAMES } from "@/workers/queues";

export interface AutomationEvaluateInput {
  organizationId: string;
  conversationId: string;
  eventType: string;
  outboxEventId?: string;
  recursionDepth?: number;
  targetWorkflowId?: string;
  skipDelay?: boolean;
}

/**
 * Builds the runtime evaluation context for a given conversation.
 */
export async function buildConversationContext(
  db: DbClient,
  organizationId: string,
  conversationId: string,
  eventType: string
): Promise<ConversationEvaluationContext | null> {
  const [conv] = await db
    .select({
      id: conversations.id,
      mailboxId: conversations.mailboxId,
      status: conversations.status,
      priority: conversations.priority,
      subject: conversations.subject,
      assignedUserId: conversations.assignedUserId,
      customerId: conversations.customerId,
      createdAt: conversations.createdAt,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.organizationId, organizationId)
      )
    )
    .limit(1);

  if (!conv) return null;

  // Fetch customer info
  let customerEmail = "";
  let customerDomain = "";
  let customerName = "";
  if (conv.customerId) {
    const [cust] = await db
      .select({
        primaryEmail: customers.primaryEmail,
        fullName: customers.fullName,
      })
      .from(customers)
      .where(eq(customers.id, conv.customerId))
      .limit(1);

    if (cust) {
      customerEmail = cust.primaryEmail || "";
      customerName = cust.fullName || "";
      if (customerEmail.includes("@")) {
        customerDomain = customerEmail.split("@")[1].toLowerCase();
      }
    }
  }

  // Fetch latest message body & attachment flag
  const [latestMsg] = await db
    .select({
      bodyText: messages.bodyText,
      hasAttachments: sql<boolean>`EXISTS (SELECT 1 FROM attachments WHERE attachments.message_id = ${messages.id})`,
    })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        eq(messages.organizationId, organizationId)
      )
    )
    .orderBy(sql`${messages.createdAt} DESC`)
    .limit(1);

  // Fetch attached tags
  const attachedTags = await db
    .select({ name: tags.name })
    .from(conversationTags)
    .innerJoin(tags, eq(conversationTags.tagId, tags.id))
    .where(eq(conversationTags.conversationId, conversationId));

  return {
    organizationId,
    conversationId: conv.id,
    mailboxId: conv.mailboxId,
    status: conv.status,
    priority: conv.priority,
    subject: conv.subject || "",
    bodyText: latestMsg?.bodyText || "",
    customerEmail,
    customerDomain,
    customerName,
    assignedUserId: conv.assignedUserId,
    hasAttachments: Boolean(latestMsg?.hasAttachments),
    tags: attachedTags.map((t) => t.name.toLowerCase()),
    createdAt: conv.createdAt,
    triggerEvent: eventType,
  };
}

/**
 * Core engine: evaluates all matching active workflows for a conversation and executes their actions.
 */
export async function runAutomationEvaluation(
  input: AutomationEvaluateInput
): Promise<{
  matchedWorkflowsCount: number;
  executedActionsCount: number;
  stoppedByRule: boolean;
}> {
  const { organizationId, conversationId, eventType, outboxEventId } = input;
  const recursionDepth = input.recursionDepth ?? 0;
  const db = getTenantDb(organizationId);

  // 1. Loop Protection: Recursion cap
  if (recursionDepth > 3) {
    console.warn(
      `[automation] Suppressed rule execution: max recursion depth (3) reached for conversation ${conversationId}`
    );
    return { matchedWorkflowsCount: 0, executedActionsCount: 0, stoppedByRule: true };
  }

  // 2. Build conversation context
  const context = await buildConversationContext(
    db,
    organizationId,
    conversationId,
    eventType
  );
  if (!context) {
    return { matchedWorkflowsCount: 0, executedActionsCount: 0, stoppedByRule: false };
  }

  // 3. Load candidate active workflows for this trigger event
  const workflowFilters = [
    eq(workflows.organizationId, organizationId),
    eq(workflows.isActive, true),
    eq(workflows.triggerType, eventType),
  ];
  if (input.targetWorkflowId) {
    workflowFilters.push(eq(workflows.id, input.targetWorkflowId));
  }

  const candidateWorkflows = await db
    .select()
    .from(workflows)
    .where(and(...workflowFilters))
    .orderBy(asc(workflows.executionOrder));

  if (candidateWorkflows.length === 0) {
    return { matchedWorkflowsCount: 0, executedActionsCount: 0, stoppedByRule: false };
  }

  let matchedWorkflowsCount = 0;
  let executedActionsCount = 0;
  let stoppedByRule = false;

  for (const wf of candidateWorkflows) {
    if (stoppedByRule) break;

    // 4. Single-run lock (runOncePerConversation)
    if (wf.runOncePerConversation) {
      const [priorExec] = await db
        .select({ id: workflowExecutions.id })
        .from(workflowExecutions)
        .where(
          and(
            eq(workflowExecutions.organizationId, organizationId),
            eq(workflowExecutions.workflowId, wf.id),
            eq(workflowExecutions.conversationId, conversationId),
            eq(workflowExecutions.status, "completed")
          )
        )
        .limit(1);

      if (priorExec) {
        continue; // Skip because already run on this conversation
      }
    }

    // 5. Idempotency Key check
    const eventIdRef = outboxEventId || `synthetic-${Date.now()}`;
    const idempotencyKey = `wf_${wf.id}_v${wf.version}_conv_${conversationId}_evt_${eventIdRef}`;

    // 6. Fetch conditions & evaluate tree
    const condRows = await db
      .select({
        id: workflowConditions.id,
        groupIndex: workflowConditions.groupIndex,
        parentGroupIndex: workflowConditions.parentGroupIndex,
        logicalOperator: workflowConditions.logicalOperator,
        field: workflowConditions.field,
        operator: workflowConditions.operator,
        value: workflowConditions.value,
        sortOrder: workflowConditions.sortOrder,
      })
      .from(workflowConditions)
      .where(
        and(
          eq(workflowConditions.organizationId, organizationId),
          eq(workflowConditions.workflowId, wf.id)
        )
      )
      .orderBy(asc(workflowConditions.sortOrder));

    const mappedConds: ConditionRule[] = condRows.map((c) => ({
      ...c,
      logicalOperator: (c.logicalOperator === "OR" ? "OR" : "AND") as "AND" | "OR",
    }));

    const evalResult = evaluateConditionTree(mappedConds, context);

    if (!evalResult.passed) {
      continue; // Conditions did not match
    }

    if (!input.skipDelay && (wf.delaySeconds ?? 0) > 0) {
      await enqueueTenantJob(
        QUEUE_NAMES.AUTOMATION_EVALUATE,
        organizationId,
        {
          conversationId,
          eventType,
          outboxEventId: outboxEventId
            ? `${outboxEventId}:delayed:${wf.id}`
            : undefined,
          recursionDepth,
          targetWorkflowId: wf.id,
          skipDelay: true,
        },
        { startAfter: wf.delaySeconds }
      );
      continue;
    }

    matchedWorkflowsCount++;

    // 7. Load sequential actions
    const actRows = await db
      .select({
        id: workflowActions.id,
        stepOrder: workflowActions.stepOrder,
        actionType: workflowActions.actionType,
        actionPayload: workflowActions.actionPayload,
      })
      .from(workflowActions)
      .where(
        and(
          eq(workflowActions.organizationId, organizationId),
          eq(workflowActions.workflowId, wf.id)
        )
      )
      .orderBy(asc(workflowActions.stepOrder));

    // 8. Record execution attempt in workflow_executions
    let executionId = "";
    try {
      const [createdExec] = await db
        .insert(workflowExecutions)
        .values({
          organizationId,
          workflowId: wf.id,
          workflowVersion: wf.version,
          conversationId,
          idempotencyKey,
          status: "running",
          recursionDepth,
        })
        .returning({ id: workflowExecutions.id });

      executionId = createdExec?.id || "";
    } catch {
      // Duplicate idempotency key collision -> skip
      continue;
    }

    // 9. Execute actions sequentially inside transaction
    let anyActionFailed = false;
    let executionErrorMessage: string | null = null;

    for (const act of actRows) {
      const actRes = await executeWorkflowAction(db, act, context);

      if (executionId) {
        await db.insert(workflowExecutionLogs).values({
          organizationId,
          executionId,
          stepOrder: act.stepOrder,
          actionType: act.actionType,
          status: actRes.status,
          details: actRes.details || null,
        });
      }

      if (actRes.status === "failed") {
        anyActionFailed = true;
        executionErrorMessage = actRes.error || "Action execution error";
      } else {
        executedActionsCount++;
      }

      if (actRes.stopProcessingNextWorkflows) {
        stoppedByRule = true;
        break;
      }
    }

    // 10. Finalize execution status
    if (executionId) {
      const finalStatus = anyActionFailed ? "failed" : "completed";
      await db
        .update(workflowExecutions)
        .set({
          status: finalStatus,
          errorMessage: executionErrorMessage,
        })
        .where(eq(workflowExecutions.id, executionId));

      await db
        .update(workflows)
        .set({
          totalExecutionsCount: sql`${workflows.totalExecutionsCount} + 1`,
          failedExecutionsCount: anyActionFailed
            ? sql`${workflows.failedExecutionsCount} + 1`
            : workflows.failedExecutionsCount,
          lastExecutedAt: new Date(),
        })
        .where(eq(workflows.id, wf.id));
    }
  }

  return { matchedWorkflowsCount, executedActionsCount, stoppedByRule };
}

/**
 * In-process fallback: schedules automation evaluation with a 500ms debounce
 * for standalone Next.js dev server without pg-boss worker.
 */
const inProcessTimerMap = new Map<string, NodeJS.Timeout>();

export function scheduleInProcessAutomationEvaluate(
  input: AutomationEvaluateInput
) {
  const key = `${input.organizationId}:${input.conversationId}:${input.eventType}`;
  if (inProcessTimerMap.has(key)) {
    clearTimeout(inProcessTimerMap.get(key)!);
  }

  const timer = setTimeout(async () => {
    inProcessTimerMap.delete(key);
    try {
      await runAutomationEvaluation(input);
    } catch (err) {
      console.warn("[automation] In-process evaluation error:", err);
    }
  }, 500);

  inProcessTimerMap.set(key, timer);
}

import { TenantJobData } from "./boss";
import { runAutomationEvaluation } from "@/lib/automation/runner";

export interface AutomationJobPayload extends TenantJobData {
  conversationId: string;
  eventType: string;
  outboxEventId?: string;
  recursionDepth?: number;
  targetWorkflowId?: string;
  skipDelay?: boolean;
}

/**
 * Worker job processor for pg-boss queue `automation.evaluate` (Phase 9).
 */
export async function processAutomationJob(payload: AutomationJobPayload): Promise<{
  matchedWorkflowsCount: number;
  executedActionsCount: number;
  stoppedByRule: boolean;
}> {
  const {
    organizationId,
    conversationId,
    eventType,
    outboxEventId,
    recursionDepth,
    targetWorkflowId,
    skipDelay,
  } = payload;

  if (!organizationId || !conversationId) {
    throw new Error(
      `[automation.worker] Missing required job fields (org: ${organizationId}, conv: ${conversationId})`
    );
  }

  return runAutomationEvaluation({
    organizationId,
    conversationId,
    eventType: eventType || "conversation.created",
    outboxEventId,
    recursionDepth: recursionDepth ?? 0,
    targetWorkflowId,
    skipDelay,
  });
}


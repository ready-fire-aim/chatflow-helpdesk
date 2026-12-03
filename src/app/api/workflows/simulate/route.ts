import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  workflows,
  workflowConditions,
  workflowActions,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { buildConversationContext } from "@/lib/automation/runner";
import {
  evaluateConditionTree,
  ConversationEvaluationContext,
} from "@/lib/automation/condition-evaluator";

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const db = getTenantDb(orgId);
    const body = await request.json();

    const { workflowId, conversationId, mockData } = body;

    let context: ConversationEvaluationContext | null = null;

    if (conversationId) {
      context = await buildConversationContext(
        db,
        orgId,
        conversationId,
        "simulator.dry_run"
      );
    }

    if (!context && mockData) {
      context = {
        organizationId: orgId,
        conversationId: "simulated-id",
        mailboxId: mockData.mailboxId || "all",
        status: mockData.status || "open",
        priority: mockData.priority || "normal",
        subject: mockData.subject || "Sample ticket subject",
        bodyText: mockData.bodyText || "Sample message body",
        customerEmail: mockData.customerEmail || "customer@example.com",
        customerDomain:
          (mockData.customerEmail || "customer@example.com").split("@")[1] ||
          "example.com",
        customerName: mockData.customerName || "Sample Customer",
        customerType: mockData.customerType || "standard",
        assignedUserId: mockData.assignedUserId || null,
        assignedTeamId: mockData.assignedTeamId || null,
        hasAttachments: Boolean(mockData.hasAttachments),
        tags: Array.isArray(mockData.tags) ? mockData.tags : [],
        createdAt: new Date(),
        triggerEvent: mockData.triggerType || "conversation.created",
      };
    }

    if (!context) {
      return NextResponse.json(
        { error: "Provide a valid conversationId or mockData object for simulation." },
        { status: 400 }
      );
    }

    // Load conditions & actions: either from workflowId or from body if designing in editor
    let conditions = Array.isArray(body.conditions) ? body.conditions : [];
    let actions = Array.isArray(body.actions) ? body.actions : [];

    if (workflowId && (!conditions.length || !actions.length)) {
      const condRows = await db
        .select()
        .from(workflowConditions)
        .where(
          and(
            eq(workflowConditions.organizationId, orgId),
            eq(workflowConditions.workflowId, workflowId)
          )
        )
        .orderBy(asc(workflowConditions.sortOrder));

      const actRows = await db
        .select()
        .from(workflowActions)
        .where(
          and(
            eq(workflowActions.organizationId, orgId),
            eq(workflowActions.workflowId, workflowId)
          )
        )
        .orderBy(asc(workflowActions.stepOrder));

      if (!conditions.length) conditions = condRows;
      if (!actions.length) actions = actRows;
    }

    const evalResult = evaluateConditionTree(conditions, context);

    // Prepare simulated action previews
    const simulatedActions = actions.map((act: { stepOrder?: number; actionType?: string; actionPayload?: Record<string, unknown> }) => ({
      stepOrder: act.stepOrder ?? 0,
      actionType: act.actionType || "unknown",
      payload: act.actionPayload || {},
      simulatedOutcome: evalResult.passed ? "Would execute" : "Skipped (conditions failed)",
    }));

    return NextResponse.json({
      matched: evalResult.passed,
      evaluatedConditions: evalResult.stepResults,
      simulatedActions,
      contextSummary: {
        subject: context.subject,
        customerEmail: context.customerEmail,
        status: context.status,
        priority: context.priority,
        tags: context.tags,
        mailboxId: context.mailboxId,
      },
    });
  } catch (error) {
    console.error("[workflows.simulate] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to simulate workflow",
      },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  workflows,
  workflowActions,
  workflowExecutions,
  workflowExecutionLogs,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { buildConversationContext } from "@/lib/automation/runner";
import { executeWorkflowAction } from "@/lib/automation/action-executor";

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; execId: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const db = getTenantDb(orgId);
    const { id: workflowId, execId } = await params;

    const [execRow] = await db
      .select()
      .from(workflowExecutions)
      .where(
        and(
          eq(workflowExecutions.id, execId),
          eq(workflowExecutions.workflowId, workflowId),
          eq(workflowExecutions.organizationId, orgId)
        )
      )
      .limit(1);

    if (!execRow) {
      return NextResponse.json(
        { error: "Execution record not found" },
        { status: 404 }
      );
    }

    const context = await buildConversationContext(
      db,
      orgId,
      execRow.conversationId,
      "manual.retry"
    );

    if (!context) {
      return NextResponse.json(
        { error: "Target conversation no longer exists" },
        { status: 400 }
      );
    }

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

    let anyFailed = false;
    let errorMessage: string | null = null;
    let retriedActionsCount = 0;

    for (const act of actRows) {
      const actRes = await executeWorkflowAction(
        db,
        {
          id: act.id,
          stepOrder: act.stepOrder,
          actionType: act.actionType,
          actionPayload: act.actionPayload as Record<string, unknown>,
        },
        context
      );

      await db.insert(workflowExecutionLogs).values({
        organizationId: orgId,
        executionId: execRow.id,
        stepOrder: act.stepOrder,
        actionType: act.actionType,
        status: actRes.status,
        details: actRes.details || null,
      });

      if (actRes.status === "failed") {
        anyFailed = true;
        errorMessage = actRes.error || "Action failed during retry";
      } else {
        retriedActionsCount++;
      }
    }

    const finalStatus = anyFailed ? "failed" : "completed";
    await db
      .update(workflowExecutions)
      .set({
        status: finalStatus,
        retryCount: sql`${workflowExecutions.retryCount} + 1`,
        errorMessage,
      })
      .where(eq(workflowExecutions.id, execRow.id));

    return NextResponse.json({
      ok: true,
      status: finalStatus,
      retriedActionsCount,
      errorMessage,
    });
  } catch (error) {
    console.error("[workflows.retry] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to retry workflow",
      },
      { status: 500 }
    );
  }
}


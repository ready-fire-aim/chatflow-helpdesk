import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  workflowExecutions,
  workflowExecutionLogs,
  conversations,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const db = getTenantDb(orgId);
    const { id: workflowId } = await params;

    const page = Math.max(1, Number(request.nextUrl.searchParams.get("page") || 1));
    const limit = Math.min(50, Math.max(1, Number(request.nextUrl.searchParams.get("limit") || 20)));
    const offset = (page - 1) * limit;

    const execRows = await db
      .select({
        id: workflowExecutions.id,
        workflowId: workflowExecutions.workflowId,
        workflowVersion: workflowExecutions.workflowVersion,
        conversationId: workflowExecutions.conversationId,
        conversationNumber: conversations.number,
        conversationSubject: conversations.subject,
        status: workflowExecutions.status,
        recursionDepth: workflowExecutions.recursionDepth,
        retryCount: workflowExecutions.retryCount,
        errorMessage: workflowExecutions.errorMessage,
        executedAt: workflowExecutions.executedAt,
      })
      .from(workflowExecutions)
      .leftJoin(conversations, eq(workflowExecutions.conversationId, conversations.id))
      .where(
        and(
          eq(workflowExecutions.organizationId, orgId),
          eq(workflowExecutions.workflowId, workflowId)
        )
      )
      .orderBy(desc(workflowExecutions.executedAt))
      .limit(limit)
      .offset(offset);

    // Fetch step logs for all returned executions in 1 batched query
    const execIds = execRows.map((r) => r.id);
    const logsByExecId = new Map<
      string,
      Array<{
        id: string;
        stepOrder: number;
        actionType: string;
        status: string;
        details: unknown;
        createdAt: Date;
      }>
    >();

    if (execIds.length > 0) {
      const allStepLogs = await db
        .select({
          id: workflowExecutionLogs.id,
          executionId: workflowExecutionLogs.executionId,
          stepOrder: workflowExecutionLogs.stepOrder,
          actionType: workflowExecutionLogs.actionType,
          status: workflowExecutionLogs.status,
          details: workflowExecutionLogs.details,
          createdAt: workflowExecutionLogs.createdAt,
        })
        .from(workflowExecutionLogs)
        .where(
          and(
            eq(workflowExecutionLogs.organizationId, orgId),
            inArray(workflowExecutionLogs.executionId, execIds)
          )
        )
        .orderBy(workflowExecutionLogs.stepOrder);

      for (const log of allStepLogs) {
        const list = logsByExecId.get(log.executionId) || [];
        list.push({
          id: log.id,
          stepOrder: log.stepOrder,
          actionType: log.actionType,
          status: log.status,
          details: log.details,
          createdAt: log.createdAt,
        });
        logsByExecId.set(log.executionId, list);
      }
    }

    const enriched = execRows.map((row) => ({
      ...row,
      logs: logsByExecId.get(row.id) || [],
    }));

    return NextResponse.json({ executions: enriched, page, limit });
  } catch (error) {
    console.error("[workflows.[id].executions.GET] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load workflow executions",
      },
      { status: 500 }
    );
  }
}


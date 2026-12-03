import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  workflows,
  workflowConditions,
  workflowActions,
  users,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { hasPermission } from "@/lib/permissions";
import { USER_ROLES } from "@/lib/constants";

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const db = getTenantDb(orgId);

    // Fetch workflows with condition & action counts
    const wfList = await db
      .select({
        id: workflows.id,
        name: workflows.name,
        description: workflows.description,
        version: workflows.version,
        isActive: workflows.isActive,
        triggerType: workflows.triggerType,
        executionOrder: workflows.executionOrder,
        runOncePerConversation: workflows.runOncePerConversation,
        delaySeconds: workflows.delaySeconds,
        totalExecutionsCount: workflows.totalExecutionsCount,
        failedExecutionsCount: workflows.failedExecutionsCount,
        lastExecutedAt: workflows.lastExecutedAt,
        createdAt: workflows.createdAt,
        updatedAt: workflows.updatedAt,
        createdByName: users.name,
      })
      .from(workflows)
      .leftJoin(users, eq(workflows.createdByUserId, users.id))
      .where(eq(workflows.organizationId, orgId))
      .orderBy(asc(workflows.executionOrder), asc(workflows.createdAt));

    // Fetch condition & action counts across all workflows in 2 grouped queries
    const [condCounts, actCounts] = wfList.length > 0
      ? await Promise.all([
          db
            .select({
              workflowId: workflowConditions.workflowId,
              count: sql<number>`count(*)`,
            })
            .from(workflowConditions)
            .where(eq(workflowConditions.organizationId, orgId))
            .groupBy(workflowConditions.workflowId),
          db
            .select({
              workflowId: workflowActions.workflowId,
              count: sql<number>`count(*)`,
            })
            .from(workflowActions)
            .where(eq(workflowActions.organizationId, orgId))
            .groupBy(workflowActions.workflowId),
        ])
      : [[], []];

    const condMap = new Map(condCounts.map((c) => [c.workflowId, Number(c.count || 0)]));
    const actMap = new Map(actCounts.map((a) => [a.workflowId, Number(a.count || 0)]));

    const enriched = wfList.map((wf) => ({
      ...wf,
      conditionsCount: condMap.get(wf.id) || 0,
      actionsCount: actMap.get(wf.id) || 0,
    }));

    return NextResponse.json({ workflows: enriched });
  } catch (error) {
    console.error("[workflows.GET] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load workflows",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const db = getTenantDb(orgId);

    // Permission check
    const isAdmin =
      session.role?.toLowerCase() === "administrator" ||
      session.roleSlug === USER_ROLES.ADMIN;
    const canManageWorkflows =
      isAdmin || (await hasPermission(session.userId, orgId, "workflows.manage"));

    if (!canManageWorkflows) {
      return NextResponse.json(
        { error: "Forbidden: workflows.manage permission required." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const name = String(body.name || "").trim();
    const triggerType = String(body.triggerType || "conversation.created").trim();

    if (!name) {
      return NextResponse.json(
        { error: "Workflow name is required." },
        { status: 400 }
      );
    }

    const description = body.description ? String(body.description).trim() : null;
    const isActive = body.isActive !== false;
    const runOncePerConversation = Boolean(body.runOncePerConversation);
    const delaySeconds = Number(body.delaySeconds || 0);

    // Find next execution order
    const [maxOrderRow] = await db
      .select({ maxOrder: sql<number>`COALESCE(MAX(${workflows.executionOrder}), 0)` })
      .from(workflows)
      .where(eq(workflows.organizationId, orgId));

    const nextOrder = (Number(maxOrderRow?.maxOrder || 0)) + 10;

    // Create workflow inside transaction with conditions & actions
    const createdWorkflow = await db.transaction(async (tx) => {
      const [wf] = await tx
        .insert(workflows)
        .values({
          organizationId: orgId,
          name,
          description,
          version: 1,
          isActive,
          triggerType,
          executionOrder: nextOrder,
          runOncePerConversation,
          delaySeconds,
          createdByUserId: session.userId,
        })
        .returning();

      // Insert conditions
      const rawConditions = Array.isArray(body.conditions) ? body.conditions : [];
      let sortIdx = 0;
      for (const cond of rawConditions) {
        if (!cond.field || !cond.operator) continue;
        await tx.insert(workflowConditions).values({
          organizationId: orgId,
          workflowId: wf.id,
          groupIndex: Number(cond.groupIndex || 0),
          parentGroupIndex: cond.parentGroupIndex ? Number(cond.parentGroupIndex) : null,
          logicalOperator: (cond.logicalOperator || "AND").toUpperCase(),
          field: String(cond.field).trim(),
          operator: String(cond.operator).trim(),
          value: cond.value ?? "",
          sortOrder: sortIdx++,
        });
      }

      // Insert actions
      const rawActions = Array.isArray(body.actions) ? body.actions : [];
      let actStep = 0;
      for (const act of rawActions) {
        if (!act.actionType) continue;
        await tx.insert(workflowActions).values({
          organizationId: orgId,
          workflowId: wf.id,
          stepOrder: actStep++,
          actionType: String(act.actionType).trim(),
          actionPayload: act.actionPayload || {},
        });
      }

      return wf;
    });

    return NextResponse.json({ ok: true, workflow: createdWorkflow });
  } catch (error) {
    console.error("[workflows.POST] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to create workflow",
      },
      { status: 500 }
    );
  }
}


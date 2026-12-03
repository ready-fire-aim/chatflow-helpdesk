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

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const db = getTenantDb(orgId);
    const { id } = await params;

    const [wf] = await db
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
      .where(and(eq(workflows.id, id), eq(workflows.organizationId, orgId)))
      .limit(1);

    if (!wf) {
      return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
    }

    const conditions = await db
      .select()
      .from(workflowConditions)
      .where(
        and(
          eq(workflowConditions.organizationId, orgId),
          eq(workflowConditions.workflowId, id)
        )
      )
      .orderBy(asc(workflowConditions.sortOrder));

    const actions = await db
      .select()
      .from(workflowActions)
      .where(
        and(
          eq(workflowActions.organizationId, orgId),
          eq(workflowActions.workflowId, id)
        )
      )
      .orderBy(asc(workflowActions.stepOrder));

    return NextResponse.json({ workflow: { ...wf, conditions, actions } });
  } catch (error) {
    console.error("[workflows.[id].GET] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load workflow",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(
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
    const { id } = await params;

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

    const [existing] = await db
      .select()
      .from(workflows)
      .where(and(eq(workflows.id, id), eq(workflows.organizationId, orgId)))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
    }

    // Update inside transaction
    const updated = await db.transaction(async (tx) => {
      const updates: Record<string, unknown> = {
        updatedAt: new Date(),
        version: existing.version + 1,
      };

      if (body.name !== undefined) updates.name = String(body.name).trim();
      if (body.description !== undefined) updates.description = body.description ? String(body.description).trim() : null;
      if (body.triggerType !== undefined) updates.triggerType = String(body.triggerType).trim();
      if (body.isActive !== undefined) updates.isActive = Boolean(body.isActive);
      if (body.runOncePerConversation !== undefined) updates.runOncePerConversation = Boolean(body.runOncePerConversation);
      if (body.delaySeconds !== undefined) updates.delaySeconds = Number(body.delaySeconds || 0);
      if (body.executionOrder !== undefined) updates.executionOrder = Number(body.executionOrder || 100);

      const [wf] = await tx
        .update(workflows)
        .set(updates)
        .where(eq(workflows.id, id))
        .returning();

      // If conditions provided, overwrite conditions
      if (Array.isArray(body.conditions)) {
        await tx
          .delete(workflowConditions)
          .where(eq(workflowConditions.workflowId, id));

        let sortIdx = 0;
        for (const cond of body.conditions) {
          if (!cond.field || !cond.operator) continue;
          await tx.insert(workflowConditions).values({
            organizationId: orgId,
            workflowId: id,
            groupIndex: Number(cond.groupIndex || 0),
            parentGroupIndex: cond.parentGroupIndex ? Number(cond.parentGroupIndex) : null,
            logicalOperator: (cond.logicalOperator || "AND").toUpperCase(),
            field: String(cond.field).trim(),
            operator: String(cond.operator).trim(),
            value: cond.value ?? "",
            sortOrder: sortIdx++,
          });
        }
      }

      // If actions provided, overwrite actions
      if (Array.isArray(body.actions)) {
        await tx
          .delete(workflowActions)
          .where(eq(workflowActions.workflowId, id));

        let actStep = 0;
        for (const act of body.actions) {
          if (!act.actionType) continue;
          await tx.insert(workflowActions).values({
            organizationId: orgId,
            workflowId: id,
            stepOrder: actStep++,
            actionType: String(act.actionType).trim(),
            actionPayload: act.actionPayload || {},
          });
        }
      }

      return wf;
    });

    return NextResponse.json({ ok: true, workflow: updated });
  } catch (error) {
    console.error("[workflows.[id].PATCH] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to update workflow",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const db = getTenantDb(orgId);
    const { id } = await params;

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

    await db
      .delete(workflows)
      .where(and(eq(workflows.id, id), eq(workflows.organizationId, orgId)));

    return NextResponse.json({ ok: true, message: "Workflow deleted" });
  } catch (error) {
    console.error("[workflows.[id].DELETE] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to delete workflow",
      },
      { status: 500 }
    );
  }
}


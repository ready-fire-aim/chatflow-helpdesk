import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { workflows } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { hasPermission } from "@/lib/permissions";
import { USER_ROLES } from "@/lib/constants";

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const db = getTenantDb(orgId);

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
    const orderedIds: string[] = Array.isArray(body.orderedIds)
      ? body.orderedIds
      : [];

    if (orderedIds.length === 0) {
      return NextResponse.json(
        { error: "orderedIds array is required" },
        { status: 400 }
      );
    }

    await db.transaction(async (tx) => {
      let order = 10;
      for (const id of orderedIds) {
        if (!id) continue;
        await tx
          .update(workflows)
          .set({ executionOrder: order, updatedAt: new Date() })
          .where(and(eq(workflows.id, id), eq(workflows.organizationId, orgId)));
        order += 10;
      }
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[workflows.reorder] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to reorder workflows",
      },
      { status: 500 }
    );
  }
}


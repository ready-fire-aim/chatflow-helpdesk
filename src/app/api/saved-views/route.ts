import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, or } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { savedInboxViews, users } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { recordAuditLog } from "@/lib/audit";

const DEFAULT_ORG_ID = "11111111-1111-4111-8111-111111111111";

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session?.organizationId) {
      return NextResponse.json({ savedViews: [] });
    }
    const orgId = session.organizationId;
    const db = getTenantDb(orgId);
    const userId = session.userId;

    const existing = await db
      .select()
      .from(savedInboxViews)
      .where(eq(savedInboxViews.organizationId, orgId))
      .orderBy(asc(savedInboxViews.sortOrder), asc(savedInboxViews.createdAt));

    const visibleViews = userId
      ? existing.filter((v) => v.isShared || v.createdByUserId === userId)
      : existing;

    return NextResponse.json({ savedViews: visibleViews });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load saved inbox views.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }
    const orgId = session.organizationId;
    const db = getTenantDb(orgId);
    const userId = session.userId;

    const body = await request.json();
    const name = String(body.name || "").trim();
    if (!name) {
      return NextResponse.json(
        { error: "View name is required." },
        { status: 400 }
      );
    }

    const filters = {
      statuses: Array.isArray(body.statuses) ? body.statuses.map(String) : ["open"],
      priorities: Array.isArray(body.priorities)
        ? body.priorities.map(String)
        : undefined,
      mailboxIds: Array.isArray(body.mailboxIds)
        ? body.mailboxIds.map(String)
        : undefined,
      tagIds: Array.isArray(body.tagIds) ? body.tagIds.map(String) : undefined,
    };

    const [created] = await db
      .insert(savedInboxViews)
      .values({
        organizationId: orgId,
        name,
        icon: body.icon ? String(body.icon) : "Filter",
        createdByUserId: userId,
        isShared: body.isShared !== false,
        filters,
        sortOrder: Number(body.sortOrder || 50),
      })
      .returning();

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: userId,
      action: "saved_view.created",
      entityType: "saved_inbox_view",
      entityId: created.id,
      metadata: { name: created.name, filters },
    });

    return NextResponse.json({ ok: true, savedView: created }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create saved inbox view.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession();
    const orgId = session?.organizationId || DEFAULT_ORG_ID;
    const db = getTenantDb(orgId);
    const id = request.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id is required." }, { status: 400 });
    }

    await db
      .delete(savedInboxViews)
      .where(
        and(
          eq(savedInboxViews.id, id),
          eq(savedInboxViews.organizationId, orgId)
        )
      );

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to delete saved inbox view.",
      },
      { status: 500 }
    );
  }
}


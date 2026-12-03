import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { tags } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    const rows = await db
      .select()
      .from(tags)
      .where(eq(tags.organizationId, orgId))
      .orderBy(asc(tags.name));

    return NextResponse.json({ tags: rows });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load tags.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);
    const body = await request.json();

    const name = String(body.name || "").trim();
    const color = String(body.color || "#2563eb").trim();
    const description = body.description ? String(body.description).trim() : null;

    if (!name) {
      return NextResponse.json(
        { error: "Tag name is required." },
        { status: 400 }
      );
    }

    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "tag";

    const [created] = await db
      .insert(tags)
      .values({
        organizationId: orgId,
        name,
        slug,
        color,
        description,
      })
      .onConflictDoUpdate({
        target: [tags.organizationId, tags.slug],
        set: { name, color, description, updatedAt: new Date() },
      })
      .returning();

    return NextResponse.json({ ok: true, tag: created });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to create tag.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId =
      session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);
    const body = await request.json();

    const id = String(body.id || "").trim();
    const name = String(body.name || "").trim();
    if (!id || !name) {
      return NextResponse.json(
        { error: "Tag ID and name are required." },
        { status: 400 }
      );
    }

    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "tag";

    const updates: Partial<typeof tags.$inferInsert> = {
      name,
      slug,
      updatedAt: new Date(),
    };
    if (typeof body.color === "string" && body.color.trim()) {
      updates.color = body.color.trim();
    }
    if (body.description !== undefined) {
      updates.description = body.description
        ? String(body.description).trim()
        : null;
    }

    const [updated] = await db
      .update(tags)
      .set(updates)
      .where(and(eq(tags.id, id), eq(tags.organizationId, orgId)))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Tag not found." }, { status: 404 });
    }

    return NextResponse.json({ ok: true, tag: updated });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to update tag.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);
    const id = request.nextUrl.searchParams.get("id");

    if (!id) {
      return NextResponse.json(
        { error: "Tag ID is required." },
        { status: 400 }
      );
    }

    await db
      .delete(tags)
      .where(and(eq(tags.id, id), eq(tags.organizationId, orgId)));

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to delete tag.",
      },
      { status: 500 }
    );
  }
}


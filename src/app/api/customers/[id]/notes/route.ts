import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { customerNotes, customers, users } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id: customerId } = await context.params;
    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    const notes = await db
      .select({
        id: customerNotes.id,
        body: customerNotes.body,
        authorUserId: customerNotes.authorUserId,
        authorName: users.name,
        createdAt: customerNotes.createdAt,
      })
      .from(customerNotes)
      .leftJoin(users, eq(customerNotes.authorUserId, users.id))
      .where(
        and(
          eq(customerNotes.organizationId, orgId),
          eq(customerNotes.customerId, customerId)
        )
      )
      .orderBy(desc(customerNotes.createdAt));

    return NextResponse.json({ notes });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to fetch customer notes.",
      },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id: customerId } = await context.params;
    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    const body = await request.json();
    const noteText = String(body.body || "").trim();

    if (!noteText) {
      return NextResponse.json(
        { error: "Note text cannot be empty." },
        { status: 400 }
      );
    }

    // Verify customer exists
    const [customer] = await db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(eq(customers.id, customerId), eq(customers.organizationId, orgId))
      )
      .limit(1);

    if (!customer) {
      return NextResponse.json({ error: "Customer not found." }, { status: 404 });
    }

    const [note] = await db
      .insert(customerNotes)
      .values({
        organizationId: orgId,
        customerId,
        authorUserId: session.userId,
        body: noteText,
      })
      .returning();

    return NextResponse.json({ ok: true, note });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to add customer note.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id: customerId } = await context.params;
    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);
    const noteId = request.nextUrl.searchParams.get("noteId");

    if (!noteId) {
      return NextResponse.json({ error: "noteId parameter required." }, { status: 400 });
    }

    await db
      .delete(customerNotes)
      .where(
        and(
          eq(customerNotes.id, noteId),
          eq(customerNotes.customerId, customerId),
          eq(customerNotes.organizationId, orgId)
        )
      );

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to delete customer note.",
      },
      { status: 500 }
    );
  }
}


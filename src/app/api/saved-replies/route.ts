import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { savedReplies } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);
    const mailboxId = request.nextUrl.searchParams.get("mailboxId");

    // Conditions: scoped by organization, not archived, and either mailbox matches or is general (null)
    const conditions = [
      eq(savedReplies.organizationId, orgId),
      eq(savedReplies.isArchived, false),
    ];

    if (mailboxId && mailboxId !== "all") {
      conditions.push(
        or(
          eq(savedReplies.mailboxId, mailboxId),
          isNull(savedReplies.mailboxId)
        )!
      );
    }

    const replies = await db
      .select()
      .from(savedReplies)
      .where(and(...conditions))
      .orderBy(desc(savedReplies.usageCount), desc(savedReplies.createdAt));

    return NextResponse.json({ savedReplies: replies });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to fetch saved replies.",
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
    const bodyHtml = String(body.bodyHtml || "").trim();
    const subject = body.subject ? String(body.subject).trim() : null;
    const mailboxId = body.mailboxId || null;

    if (!name || !bodyHtml) {
      return NextResponse.json(
        { error: "Name and body content are required." },
        { status: 400 }
      );
    }

    // Detect variables used
    const variableMatches = bodyHtml.match(/{%[a-zA-Z0-9_.]+%}/g) || [];
    const uniqueVars = Array.from(new Set(variableMatches));

    const [created] = await db
      .insert(savedReplies)
      .values({
        organizationId: orgId,
        mailboxId,
        name,
        subject,
        bodyHtml,
        variablesUsed: uniqueVars,
        createdByUserId: session.userId,
      })
      .returning();

    return NextResponse.json({ ok: true, savedReply: created });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create saved reply.",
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
    const bodyHtml = String(body.bodyHtml || "").trim();
    if (!id || !name || !bodyHtml) {
      return NextResponse.json(
        { error: "Saved reply ID, name, and body content are required." },
        { status: 400 }
      );
    }

    const variableMatches = bodyHtml.match(/{%[a-zA-Z0-9_.]+%}/g) || [];
    const uniqueVars = Array.from(new Set(variableMatches));

    const updates: Partial<typeof savedReplies.$inferInsert> = {
      name,
      bodyHtml,
      variablesUsed: uniqueVars,
      updatedAt: new Date(),
    };
    if (body.subject !== undefined) {
      updates.subject = body.subject ? String(body.subject).trim() : null;
    }
    if (body.mailboxId !== undefined) {
      updates.mailboxId = body.mailboxId || null;
    }

    const [updated] = await db
      .update(savedReplies)
      .set(updates)
      .where(
        and(eq(savedReplies.id, id), eq(savedReplies.organizationId, orgId))
      )
      .returning();

    if (!updated) {
      return NextResponse.json(
        { error: "Saved reply not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true, savedReply: updated });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update saved reply.",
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
        { error: "Saved reply ID is required." },
        { status: 400 }
      );
    }

    if (id.startsWith("default-")) {
      return NextResponse.json({ ok: true });
    }

    await db
      .update(savedReplies)
      .set({ isArchived: true, updatedAt: new Date() })
      .where(
        and(eq(savedReplies.id, id), eq(savedReplies.organizationId, orgId))
      );

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to archive saved reply.",
      },
      { status: 500 }
    );
  }
}


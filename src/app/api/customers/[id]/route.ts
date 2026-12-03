import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  conversations,
  customerCompanies,
  customerEmails,
  customerNotes,
  customers,
  users,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { hasPermission } from "@/lib/permissions";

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

    const [customer] = await db
      .select()
      .from(customers)
      .where(
        and(eq(customers.id, customerId), eq(customers.organizationId, orgId))
      )
      .limit(1);

    if (!customer) {
      return NextResponse.json(
        { error: "Customer not found." },
        { status: 404 }
      );
    }

    // Parallel fetch: emails, notes, past conversations, and company
    const [linkedEmails, notes, pastConversations, company] = await Promise.all([
      db
        .select()
        .from(customerEmails)
        .where(
          and(
            eq(customerEmails.organizationId, orgId),
            eq(customerEmails.customerId, customer.id)
          )
        )
        .orderBy(desc(customerEmails.isPrimary), desc(customerEmails.createdAt)),

      db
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
            eq(customerNotes.customerId, customer.id)
          )
        )
        .orderBy(desc(customerNotes.createdAt)),

      db
        .select({
          id: conversations.id,
          number: conversations.number,
          subject: conversations.subject,
          status: conversations.status,
          priority: conversations.priority,
          mailboxId: conversations.mailboxId,
          lastReplyAt: conversations.lastReplyAt,
          createdAt: conversations.createdAt,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            eq(conversations.customerId, customer.id)
          )
        )
        .orderBy(desc(conversations.createdAt))
        .limit(10),

      customer.companyId
        ? db
            .select()
            .from(customerCompanies)
            .where(eq(customerCompanies.id, customer.companyId))
            .limit(1)
            .then((res) => res[0] || null)
        : Promise.resolve(null),
    ]);

    return NextResponse.json({
      customer: {
        ...customer,
        company,
        emails: linkedEmails,
        notes,
        conversations: pastConversations,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to fetch customer profile.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(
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
    const canManage = await hasPermission(session.userId, orgId, "customers.manage");
    if (!canManage) {
      return NextResponse.json(
        { error: "Forbidden: customers.manage permission required." },
        { status: 403 }
      );
    }
    const db = getTenantDb(orgId);

    const body = await request.json();
    const updateSet: Partial<typeof customers.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (body.fullName !== undefined) {
      updateSet.fullName = String(body.fullName).trim();
      const parts = updateSet.fullName.split(" ");
      updateSet.firstName = parts[0];
      updateSet.lastName = parts.length > 1 ? parts.slice(1).join(" ") : null;
    }
    if (body.companyName !== undefined) updateSet.companyName = body.companyName;
    if (body.jobTitle !== undefined) updateSet.jobTitle = body.jobTitle;
    if (body.backgroundNotes !== undefined) updateSet.backgroundNotes = body.backgroundNotes;
    if (body.city !== undefined) updateSet.city = body.city;
    if (body.state !== undefined) updateSet.state = body.state;
    if (body.country !== undefined) updateSet.country = body.country;
    if (body.phones !== undefined) updateSet.phones = body.phones;

    const [updated] = await db
      .update(customers)
      .set(updateSet)
      .where(
        and(eq(customers.id, customerId), eq(customers.organizationId, orgId))
      )
      .returning();

    return NextResponse.json({ ok: true, customer: updated });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update customer.",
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
    const canManage = await hasPermission(session.userId, orgId, "customers.manage");
    if (!canManage) {
      return NextResponse.json(
        { error: "Forbidden: customers.manage permission required." },
        { status: 403 }
      );
    }
    const db = getTenantDb(orgId);

    await db
      .delete(customers)
      .where(
        and(eq(customers.id, customerId), eq(customers.organizationId, orgId))
      );

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to delete customer.",
      },
      { status: 500 }
    );
  }
}


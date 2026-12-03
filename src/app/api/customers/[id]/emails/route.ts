import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { customerEmails, customers } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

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
    const email = String(body.email || "").trim().toLowerCase();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: "Valid email address is required." },
        { status: 400 }
      );
    }

    // Verify customer exists in tenant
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

    // Check if email is already linked in this organization
    const [existing] = await db
      .select()
      .from(customerEmails)
      .where(
        and(
          eq(customerEmails.organizationId, orgId),
          eq(customerEmails.email, email)
        )
      )
      .limit(1);

    if (existing) {
      return NextResponse.json(
        { error: "This email address is already linked to a customer." },
        { status: 409 }
      );
    }

    const [newEmail] = await db
      .insert(customerEmails)
      .values({
        organizationId: orgId,
        customerId,
        email,
        isPrimary: false,
        isVerified: true,
      })
      .returning();

    return NextResponse.json({ ok: true, email: newEmail });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to link email address.",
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
    const email = request.nextUrl.searchParams.get("email")?.trim().toLowerCase();

    if (!email) {
      return NextResponse.json({ error: "Email parameter required." }, { status: 400 });
    }

    // Don't allow deleting primary email directly
    const [row] = await db
      .select()
      .from(customerEmails)
      .where(
        and(
          eq(customerEmails.organizationId, orgId),
          eq(customerEmails.customerId, customerId),
          eq(customerEmails.email, email)
        )
      )
      .limit(1);

    if (!row) {
      return NextResponse.json({ error: "Linked email not found." }, { status: 404 });
    }

    if (row.isPrimary) {
      return NextResponse.json(
        { error: "Cannot delete primary email. Make another email primary first." },
        { status: 400 }
      );
    }

    await db
      .delete(customerEmails)
      .where(eq(customerEmails.id, row.id));

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to remove linked email.",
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
    const db = getTenantDb(orgId);
    const body = await request.json();
    const primaryEmail = String(body.primaryEmail || "").trim().toLowerCase();

    if (!primaryEmail) {
      return NextResponse.json(
        { error: "primaryEmail is required." },
        { status: 400 }
      );
    }

    await db.transaction(async (tx) => {
      // 1. Unset existing primary emails for this customer
      await tx
        .update(customerEmails)
        .set({ isPrimary: false })
        .where(
          and(
            eq(customerEmails.organizationId, orgId),
            eq(customerEmails.customerId, customerId)
          )
        );

      // 2. Set new primary email
      await tx
        .update(customerEmails)
        .set({ isPrimary: true })
        .where(
          and(
            eq(customerEmails.organizationId, orgId),
            eq(customerEmails.customerId, customerId),
            eq(customerEmails.email, primaryEmail)
          )
        );

      // 3. Update primaryEmail on customers table
      await tx
        .update(customers)
        .set({ primaryEmail, updatedAt: new Date() })
        .where(
          and(eq(customers.id, customerId), eq(customers.organizationId, orgId))
        );
    });

    return NextResponse.json({ ok: true, primaryEmail });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update primary email.",
      },
      { status: 500 }
    );
  }
}


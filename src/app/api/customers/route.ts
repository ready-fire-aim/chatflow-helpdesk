import { NextRequest, NextResponse } from "next/server";
import { and, count, desc, eq, inArray, or } from "drizzle-orm";
import { getTenantDb, ciLike } from "@/db";
import { customerCompanies, customerEmails, customers } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { hasPermission } from "@/lib/permissions";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);
    const { searchParams } = request.nextUrl;
    const q = searchParams.get("q")?.trim() || "";
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "25", 10)));
    const offset = (page - 1) * limit;

    const conditions = [eq(customers.organizationId, orgId)];

    if (q) {
      conditions.push(
        or(
          ciLike(customers.fullName, `%${q}%`),
          ciLike(customers.primaryEmail, `%${q}%`),
          ciLike(customers.companyName, `%${q}%`),
          ciLike(customers.jobTitle, `%${q}%`)
        )!
      );
    }

    // Total count and customer rows in parallel
    const [[totalRow], rows] = await Promise.all([
      db
        .select({ value: count() })
        .from(customers)
        .where(and(...conditions)),
      db
        .select({
          id: customers.id,
          fullName: customers.fullName,
          firstName: customers.firstName,
          lastName: customers.lastName,
          primaryEmail: customers.primaryEmail,
          companyId: customers.companyId,
          companyName: customers.companyName,
          jobTitle: customers.jobTitle,
          avatarUrl: customers.avatarUrl,
          phones: customers.phones,
          city: customers.city,
          state: customers.state,
          country: customers.country,
          totalConversationsCount: customers.totalConversationsCount,
          openConversationsCount: customers.openConversationsCount,
          closedConversationsCount: customers.closedConversationsCount,
          firstContactAt: customers.firstContactAt,
          lastContactAt: customers.lastContactAt,
          createdAt: customers.createdAt,
        })
        .from(customers)
        .where(and(...conditions))
        .orderBy(desc(customers.lastContactAt), desc(customers.createdAt))
        .limit(limit)
        .offset(offset),
    ]);

    const total = Number(totalRow?.value || 0);

    // Fetch linked emails for returned customers
    const customerIds = rows.map((r) => r.id);
    const emailsByCustomer: Record<string, string[]> = {};

    if (customerIds.length > 0) {
      const emailRows = await db
        .select({
          customerId: customerEmails.customerId,
          email: customerEmails.email,
        })
        .from(customerEmails)
        .where(
          and(
            eq(customerEmails.organizationId, orgId),
            inArray(customerEmails.customerId, customerIds)
          )
        );

      for (const e of emailRows) {
        if (!emailsByCustomer[e.customerId]) {
          emailsByCustomer[e.customerId] = [];
        }
        emailsByCustomer[e.customerId].push(e.email);
      }
    }

    const customersWithEmails = rows.map((r) => ({
      ...r,
      emails: emailsByCustomer[r.id] || [r.primaryEmail],
    }));

    return NextResponse.json({
      customers: customersWithEmails,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to fetch customer directory.",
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
    const canManage = await hasPermission(session.userId, orgId, "customers.manage");
    if (!canManage) {
      return NextResponse.json(
        { error: "Forbidden: customers.manage permission required." },
        { status: 403 }
      );
    }
    const db = getTenantDb(orgId);
    const body = await request.json();

    const fullName = String(body.fullName || "").trim();
    const primaryEmail = String(body.primaryEmail || "").trim().toLowerCase();

    if (!fullName || !primaryEmail) {
      return NextResponse.json(
        { error: "Full name and primary email are required." },
        { status: 400 }
      );
    }

    const nameParts = fullName.split(" ");
    const firstName = body.firstName || nameParts[0] || null;
    const lastName = body.lastName || (nameParts.length > 1 ? nameParts.slice(1).join(" ") : null);
    const companyName = body.companyName ? String(body.companyName).trim() : null;
    const jobTitle = body.jobTitle ? String(body.jobTitle).trim() : null;
    const backgroundNotes = body.backgroundNotes ? String(body.backgroundNotes).trim() : null;

    // Check if customer with primary email already exists
    const [existing] = await db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(
          eq(customers.organizationId, orgId),
          eq(customers.primaryEmail, primaryEmail)
        )
      )
      .limit(1);

    if (existing) {
      return NextResponse.json(
        { error: `A customer with email ${primaryEmail} already exists.` },
        { status: 409 }
      );
    }

    // Insert customer in transaction
    const newCustomer = await db.transaction(async (tx) => {
      const [cust] = await tx
        .insert(customers)
        .values({
          organizationId: orgId,
          fullName,
          firstName,
          lastName,
          primaryEmail,
          companyName,
          jobTitle,
          backgroundNotes,
          firstContactAt: new Date(),
          lastContactAt: new Date(),
        })
        .returning();

      // Add primary email to customerEmails table
      await tx.insert(customerEmails).values({
        organizationId: orgId,
        customerId: cust.id,
        email: primaryEmail,
        isPrimary: true,
        isVerified: true,
      });

      return cust;
    });

    return NextResponse.json({ ok: true, customer: newCustomer });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create customer.",
      },
      { status: 500 }
    );
  }
}


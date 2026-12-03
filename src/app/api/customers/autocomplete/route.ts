import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, or } from "drizzle-orm";
import { getTenantDb, ciLike } from "@/db";
import {
  customerEmails,
  customers,
  organizationMemberships,
  users,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

export interface AutocompleteContact {
  email: string;
  name: string;
  companyName?: string | null;
  source: "customer" | "teammate";
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId =
      session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);
    const q = (request.nextUrl.searchParams.get("q") || "").trim();
    const pat = `%${q}%`;

    const [primaryCustomers, secondaryEmails, teammates] = await Promise.all([
      db
        .select({
          email: customers.primaryEmail,
          name: customers.fullName,
          companyName: customers.companyName,
        })
        .from(customers)
        .where(
          q
            ? and(
                eq(customers.organizationId, orgId),
                or(
                  ciLike(customers.fullName, pat),
                  ciLike(customers.primaryEmail, pat),
                  ciLike(customers.companyName, pat)
                )
              )
            : eq(customers.organizationId, orgId)
        )
        .orderBy(desc(customers.lastContactAt), desc(customers.createdAt))
        .limit(10),

      q
        ? db
            .select({
              email: customerEmails.email,
              name: customers.fullName,
              companyName: customers.companyName,
            })
            .from(customerEmails)
            .innerJoin(customers, eq(customerEmails.customerId, customers.id))
            .where(
              and(
                eq(customers.organizationId, orgId),
                or(
                  ciLike(customerEmails.email, pat),
                  ciLike(customers.fullName, pat)
                )
              )
            )
            .limit(8)
        : Promise.resolve([]),

      db
        .select({
          email: users.email,
          name: users.name,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .where(
          q
            ? and(
                eq(organizationMemberships.organizationId, orgId),
                eq(organizationMemberships.status, "active"),
                eq(users.isSuperAdmin, false),
                or(ciLike(users.name, pat), ciLike(users.email, pat))
              )
            : and(
                eq(organizationMemberships.organizationId, orgId),
                eq(organizationMemberships.status, "active"),
                eq(users.isSuperAdmin, false)
              )
        )
        .limit(6),
    ]);

    const seen = new Set<string>();
    const contacts: AutocompleteContact[] = [];

    const addIfUnique = (
      emailRaw: string | null | undefined,
      nameRaw: string | null | undefined,
      companyName: string | null | undefined,
      source: "customer" | "teammate"
    ) => {
      const email = (emailRaw || "").trim();
      if (!email) return;
      const key = email.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      contacts.push({
        email,
        name: (nameRaw || "").trim() || email.split("@")[0],
        companyName: companyName || null,
        source,
      });
    };

    for (const c of primaryCustomers) {
      addIfUnique(c.email, c.name, c.companyName, "customer");
    }
    for (const sc of secondaryEmails) {
      addIfUnique(sc.email, sc.name, sc.companyName, "customer");
    }
    for (const t of teammates) {
      addIfUnique(t.email, t.name, null, "teammate");
    }

    return NextResponse.json({
      contacts: contacts.slice(0, 12),
    });
  } catch (error) {
    console.error("[Customers Autocomplete] Error:", error);
    return NextResponse.json(
      { error: "Failed to load contact suggestions." },
      { status: 500 }
    );
  }
}

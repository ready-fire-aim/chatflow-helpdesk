import { NextRequest, NextResponse } from "next/server";
import { and, count, desc, eq, or } from "drizzle-orm";
import { getTenantDb, ciLike } from "@/db";
import { customerCompanies } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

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

    const conditions = [eq(customerCompanies.organizationId, orgId)];
    if (q) {
      conditions.push(
        or(
          ciLike(customerCompanies.name, `%${q}%`),
          ciLike(customerCompanies.domain, `%${q}%`),
          ciLike(customerCompanies.website, `%${q}%`)
        )!
      );
    }

    const [[totalRow], rows] = await Promise.all([
      db.select({ value: count() }).from(customerCompanies).where(and(...conditions)),
      db
        .select()
        .from(customerCompanies)
        .where(and(...conditions))
        .orderBy(desc(customerCompanies.createdAt))
        .limit(limit)
        .offset(offset),
    ]);

    const total = totalRow?.value || 0;

    return NextResponse.json({
      companies: rows,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error: any) {
    console.error("[Customer Companies GET] Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

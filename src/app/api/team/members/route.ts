import { NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { organizationMemberships, roles, users } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgId = session.organizationId;
    const db = getTenantDb(orgId);

    const members = await db
      .select({
        membershipId: organizationMemberships.id,
        userId: users.id,
        name: users.name,
        email: users.email,
        image: users.image,
        roleName: roles.name,
        jobTitle: organizationMemberships.jobTitle,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.status, "active"),
          eq(users.isActive, true)
        )
      )
      .orderBy(asc(users.name));

    return NextResponse.json({
      members,
      activeMembers: members,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load organization members.",
      },
      { status: 500 }
    );
  }
}

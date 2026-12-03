import { redirect } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { organizations } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

export const dynamic = "force-dynamic";

export default async function HelpRootPage() {
  const session = await getServerSession();

  if (session?.organizationId) {
    const [activeOrg] = await db
      .select({ slug: organizations.slug })
      .from(organizations)
      .where(eq(organizations.id, session.organizationId))
      .limit(1);

    if (activeOrg?.slug) {
      redirect(`/help/${activeOrg.slug}`);
    }
  }

  const [firstOrg] = await db
    .select({ slug: organizations.slug })
    .from(organizations)
    .orderBy(asc(organizations.createdAt))
    .limit(1);

  redirect(`/help/${firstOrg?.slug || "acme"}`);
}

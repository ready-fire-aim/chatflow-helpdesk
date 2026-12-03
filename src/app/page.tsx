import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth-session";
import { db } from "@/db";
import { users } from "@/db/schema";

export const dynamic = "force-dynamic";

/**
 * Root entry point: routes brand-new self-hosted instances to /first-run,
 * unauthenticated visitors to /login, and authenticated users to /inbox.
 */
export default async function HomePage() {
  try {
    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .limit(1);
    if (!existingUser) {
      redirect("/first-run");
    }
  } catch {
    // Fall through if DB is temporarily unavailable
  }

  const session = await getServerSession();

  if (!session) {
    redirect("/login");
  }

  if (!session.organizationId) {
    redirect("/onboarding/workspace");
  }

  redirect("/inbox");
}

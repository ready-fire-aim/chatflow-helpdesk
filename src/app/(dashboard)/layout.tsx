import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth-session";
import { TopNavbar } from "@/components/layout/top-navbar";
import { WorkspaceProvider } from "@/components/providers/workspace-provider";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  // If user has no active workspace yet, route to workspace creation
  if (!session.organizationId) {
    redirect("/onboarding/workspace");
  }

  return (
    <WorkspaceProvider>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-50">
        <TopNavbar />
        <main className="flex flex-1 overflow-hidden">{children}</main>
      </div>
    </WorkspaceProvider>
  );
}

import { Suspense } from "react";
import { InboxSidebar } from "@/components/layout/inbox-sidebar";

export default function InboxLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-full w-full overflow-hidden bg-white">
      <Suspense
        fallback={
          <div className="w-56 shrink-0 border-r border-slate-200 bg-slate-50" />
        }
      >
        <InboxSidebar />
      </Suspense>
      <div className="flex flex-1 overflow-hidden">{children}</div>
    </div>
  );
}


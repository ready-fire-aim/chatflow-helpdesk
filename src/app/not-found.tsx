import Link from "next/link";
import { Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 p-6 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
        <Inbox className="h-6 w-6" />
      </div>
      <h1 className="mt-4 text-xl font-bold text-slate-900">
        404 — Page Not Found
      </h1>
      <p className="mt-1 max-w-md text-xs text-slate-500">
        The conversation, mailbox, or help center page you requested could not be found in this organization workspace.
      </p>
      <div className="mt-5 flex items-center gap-3">
        <Button asChild>
          <Link href="/inbox">Return to Shared Inbox</Link>
        </Button>
      </div>
    </div>
  );
}


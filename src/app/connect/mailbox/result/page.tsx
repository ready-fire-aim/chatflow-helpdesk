"use client";

import * as React from "react";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, ShieldCheck, X } from "lucide-react";

function ConnectResultContent() {
  const searchParams = useSearchParams();
  const status = searchParams.get("status") || "success";
  const email = searchParams.get("email") || "";
  const mailboxName = searchParams.get("mailbox") || "";
  const orgName = searchParams.get("org") || "your workspace";
  const errorMessage = searchParams.get("message") || "";
  const [closedAttempted, setClosedAttempted] = React.useState(false);

  const isSuccess = status === "success";

  const handleCloseTab = () => {
    window.close();
    setClosedAttempted(true);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-xl space-y-5 text-slate-900">
        {isSuccess ? (
          <>
            <div className="flex flex-col items-center text-center space-y-2.5 pt-1">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <h1 className="text-lg font-bold text-slate-900">
                Mailbox Connected!
              </h1>
              <p className="text-xs text-slate-600 leading-relaxed">
                {mailboxName ? (
                  <>
                    <strong>{mailboxName}</strong> (
                    <span className="font-semibold text-slate-900">{email}</span>
                    )
                  </>
                ) : (
                  <strong className="text-slate-900">
                    {email || "Your mailbox"}
                  </strong>
                )}{" "}
                is now securely connected to{" "}
                <strong className="text-slate-900">{orgName}</strong>.
              </p>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-900 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-800">
                <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>Ready for New Emails</span>
              </div>
              <p className="text-emerald-800 leading-relaxed">
                Your main HelpDesk window has automatically updated to{" "}
                <strong>Connected</strong>. Ready to receive new emails going
                forward (older emails were skipped). You can backfill history
                anytime via Full Sync.
              </p>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={handleCloseTab}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer transition-colors"
              >
                <X className="h-3.5 w-3.5" />
                <span>Close This Tab</span>
              </button>
              <p className="text-center text-[11px] text-slate-500">
                {closedAttempted
                  ? "You can now safely close this browser tab manually (Ctrl+W / Cmd+W)."
                  : "You may safely close this browser tab and return to your main Chrome profile."}
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-600">
                <AlertCircle className="h-6 w-6" />
              </div>
              <div>
                <h1 className="text-base font-bold text-slate-900">
                  Connection Could Not Complete
                </h1>
                <p className="text-xs text-slate-500">
                  Mailbox Authorization Error
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-800 leading-relaxed">
              {errorMessage ||
                "An unexpected error occurred while exchanging OAuth credentials. Please generate a fresh authorization link from Settings → Mailboxes."}
            </div>

            <p className="text-xs text-slate-500 leading-relaxed">
              Return to your main HelpDesk window under{" "}
              <strong className="text-slate-700">Settings → Mailboxes</strong>{" "}
              and click <strong>Authorize / Copy Link</strong> to try again.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

export default function ConnectMailboxResultPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 text-xs text-slate-500">
          Finalizing mailbox connection...
        </div>
      }
    >
      <ConnectResultContent />
    </Suspense>
  );
}

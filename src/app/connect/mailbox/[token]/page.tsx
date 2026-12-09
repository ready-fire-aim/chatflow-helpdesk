import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Lock,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { getEnvVar } from "@/cloudflare/env";
import {
  getProviderConnectEndpoint,
  getProviderHumanName,
  verifyMailboxConnectToken,
} from "@/lib/mailbox/connect-token";

export const dynamic = "force-dynamic";

interface ConnectMailboxTokenPageProps {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function pickParam(
  params: Record<string, string | string[] | undefined>,
  key: string
): string {
  const val = params[key];
  if (Array.isArray(val)) return val[0] || "";
  return val || "";
}

export default async function ConnectMailboxTokenPage({
  params,
  searchParams,
}: ConnectMailboxTokenPageProps) {
  const { token } = await params;
  const query = await searchParams;
  const errorCode = pickParam(query, "error");
  const actualEmail = pickParam(query, "actual");
  const expectedEmail = pickParam(query, "expected");
  const setupRequired = pickParam(query, "setup") === "required";

  const appName = getEnvVar("NEXT_PUBLIC_APP_NAME", "HelpDesk");
  const verification = await verifyMailboxConnectToken(token);

  if (!verification.ok) {
    const isExpired = verification.reason === "expired";
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-lg space-y-4 text-slate-900">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900">
                {isExpired
                  ? "Authorization Link Expired"
                  : "Authorization Link Unavailable"}
              </h1>
              <p className="text-xs text-slate-500">{appName} Mailbox Setup</p>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-600">
            {isExpired
              ? "This one-time mailbox authorization link has expired (links are valid for 24 hours)."
              : "This one-time authorization link has already been used or replaced by a newer link."}
          </p>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 leading-relaxed">
            If you just finished connecting your inbox, everything is active and
            you can close this tab. Otherwise, return to{" "}
            <strong className="text-slate-800">
              Settings → Mailboxes
            </strong>{" "}
            in your main {appName} browser window to copy a fresh link.
          </div>
        </div>
      </div>
    );
  }

  const providerLabel = getProviderHumanName(verification.provider);
  const connectEndpoint = getProviderConnectEndpoint(verification.provider);
  const authorizeHref = `${connectEndpoint}?connectToken=${encodeURIComponent(
    token
  )}`;

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-7 shadow-xl space-y-5 text-slate-900">
        {/* Header */}
        <div className="flex items-start gap-3.5 border-b border-slate-100 pb-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
            <Mail className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-600">
              {appName} · Cross-Profile Inbox Setup
            </div>
            <h1 className="text-lg font-bold text-slate-900 mt-0.5">
              Authorize {verification.mailboxName}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Workspace:{" "}
              <span className="font-semibold text-slate-700">
                {verification.orgName}
              </span>
            </p>
          </div>
        </div>

        {/* Email Mismatch Error */}
        {errorCode === "email_mismatch" && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 space-y-1.5 text-xs text-red-900">
            <div className="flex items-center gap-2 font-bold text-red-800">
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
              <span>Wrong Email Account Selected</span>
            </div>
            <p className="leading-relaxed text-red-800">
              You signed in as{" "}
              <strong className="underline">
                {actualEmail || "a different account"}
              </strong>
              , but this mailbox requires{" "}
              <strong>{expectedEmail || verification.mailboxEmail}</strong>. No
              changes were saved.
            </p>
            <p className="text-[11px] text-red-700">
              Click the button below and select{" "}
              <strong>{verification.mailboxEmail}</strong> on the account picker,
              or paste this URL into the Chrome profile where{" "}
              <strong>{verification.mailboxEmail}</strong> is signed in.
            </p>
          </div>
        )}

        {/* Generic OAuth Error */}
        {errorCode && errorCode !== "email_mismatch" && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1">
            <div className="font-bold">Authorization was not completed</div>
            <p className="text-amber-800">
              {errorCode === "oauth_cancelled" || errorCode === "access_denied"
                ? "The authorization prompt was cancelled before completion. You can try again below."
                : `Provider returned an error (${errorCode}). Please try again.`}
            </p>
          </div>
        )}

        {setupRequired && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1">
            <div className="font-bold">
              {providerLabel} OAuth Client Credentials Required
            </div>
            <p className="text-amber-800">
              Configure your {providerLabel} OAuth Client ID and Secret in the
              server environment before completing live OAuth consent.
            </p>
          </div>
        )}

        {/* Target Mailbox Summary */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-500 font-medium">Target Email</span>
            <span className="font-bold text-slate-900 bg-white px-2.5 py-1 rounded-md border border-slate-200">
              {verification.mailboxEmail}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-500 font-medium">Provider</span>
            <span className="font-semibold text-slate-800">{providerLabel}</span>
          </div>
          {verification.connectionStatus === "connected" && (
            <div className="flex items-center gap-1.5 pt-1 text-[11px] font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              <span>
                Currently connected — continuing will refresh authorization
                tokens.
              </span>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-blue-100 bg-blue-50/70 p-3 text-[11px] text-blue-900 space-y-1">
          <div className="flex items-center gap-1.5 font-semibold text-blue-800">
            <ShieldCheck className="h-3.5 w-3.5 text-blue-600 shrink-0" />
            <span>Isolated Browser Profile Support</span>
          </div>
          <p className="text-blue-800 leading-relaxed">
            You do <strong>not</strong> need to log into {appName} in this
            browser profile. On the next screen, choose{" "}
            <strong>{verification.mailboxEmail}</strong> and click{" "}
            <strong>Allow</strong>.
          </p>
        </div>

        {/* Action Button */}
        <a
          href={authorizeHref}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-blue-700"
        >
          <span>
            {errorCode === "email_mismatch"
              ? `Switch Account & Authorize ${verification.mailboxEmail}`
              : `Continue to ${providerLabel}`}
          </span>
          <ArrowRight className="h-4 w-4" />
        </a>

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400 pt-1">
          <Lock className="h-3 w-3" />
          <span>
            Single-use encrypted link · Expires{" "}
            {verification.expiresAt.toLocaleString()}
          </span>
        </div>
      </div>
    </div>
  );
}

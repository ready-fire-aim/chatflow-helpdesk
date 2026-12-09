"use client";

import * as React from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { MailboxProvider } from "@/db/schema/mailboxes";

export interface ExistingMailboxAuthTarget {
  id: string;
  name: string;
  email: string;
  provider: MailboxProvider | string;
}

interface ConnectMailboxModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: () => void;
  authorizeTarget?: ExistingMailboxAuthTarget | null;
}

type ProviderOption = {
  id: MailboxProvider;
  label: string;
  description: string;
  emailLabel: string;
  ready: boolean;
  connectPath: string | null;
};

const PROVIDER_OPTIONS: ProviderOption[] = [
  {
    id: "gmail_oauth",
    label: "Google Workspace / Gmail",
    description:
      "Full 2-way Gmail sync & send. Copy a one-time link into any Chrome profile (no same-profile login required).",
    emailLabel: "Google Workspace / Gmail Address",
    ready: true,
    connectPath: "/api/mailboxes/connect/google",
  },
  {
    id: "outlook_oauth",
    label: "Microsoft 365 / Outlook",
    description:
      "Entra ID OAuth for Outlook & Microsoft 365. Works across any separate browser profile via one-time link.",
    emailLabel: "Microsoft 365 / Outlook Address",
    ready: true,
    connectPath: "/api/mailboxes/connect/microsoft",
  },
  {
    id: "zoho_oauth",
    label: "Zoho Mail",
    description:
      "Zoho OAuth with multi-region data centers and cross-profile authorization link.",
    emailLabel: "Zoho Mail Address",
    ready: true,
    connectPath: "/api/mailboxes/connect/zoho",
  },
];

const DEV_SIMULATION_ENABLED =
  process.env.NEXT_PUBLIC_ENABLE_DEV_SIMULATION === "true";

export function ConnectMailboxModal({
  isOpen,
  onClose,
  onCreated,
  authorizeTarget = null,
}: ConnectMailboxModalProps) {
  const [step, setStep] = React.useState<"provider" | "details" | "authorize">(
    "provider"
  );
  const [provider, setProvider] =
    React.useState<MailboxProvider>("gmail_oauth");
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // Step 3: Cross-profile authorization state
  const [createdMailboxId, setCreatedMailboxId] = React.useState<string | null>(
    null
  );
  const [connectUrl, setConnectUrl] = React.useState<string>("");
  const connectUrlRef = React.useRef<string>("");
  React.useEffect(() => {
    connectUrlRef.current = connectUrl;
  }, [connectUrl]);
  const [isGeneratingLink, setIsGeneratingLink] = React.useState(false);
  const [copiedLink, setCopiedLink] = React.useState(false);
  const [isEmailingLink, setIsEmailingLink] = React.useState(false);
  const [emailLinkNotice, setEmailLinkNotice] = React.useState<{
    type: "success" | "warning";
    text: string;
  } | null>(null);
  const [isConnectedLive, setIsConnectedLive] = React.useState(false);

  const selected =
    PROVIDER_OPTIONS.find((p) => p.id === provider) || PROVIDER_OPTIONS[0];

  const onCreatedRef = React.useRef(onCreated);
  React.useEffect(() => {
    onCreatedRef.current = onCreated;
  }, [onCreated]);

  const authorizeTargetRef = React.useRef(authorizeTarget);
  React.useEffect(() => {
    authorizeTargetRef.current = authorizeTarget;
  }, [authorizeTarget]);

  const generateConnectLink = React.useCallback(
    async (
      targetId: string,
      targetProvider: string,
      sendEmailOption = false,
      fallbackEmail = ""
    ) => {
      if (sendEmailOption) {
        setIsEmailingLink(true);
        setEmailLinkNotice(null);
        if (!connectUrlRef.current) {
          setIsGeneratingLink(true);
          setErrorMsg(null);
        }
      } else {
        setIsGeneratingLink(true);
        setErrorMsg(null);
      }

      try {
        const res = await fetch(`/api/mailboxes/${targetId}/connect-link`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider: targetProvider,
            sendEmail: sendEmailOption,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setErrorMsg(
            data?.error || "Failed to generate cross-profile connect link."
          );
          return;
        }
        if (data?.connectUrl) {
          setConnectUrl(data.connectUrl);
        }
        if (sendEmailOption) {
          if (data?.emailSent) {
            setEmailLinkNotice({
              type: "success",
              text: `Authorization link emailed to ${data.email || fallbackEmail || "the inbox"}! Open that inbox in its Chrome profile and click Authorize.`,
            });
          } else {
            setEmailLinkNotice({
              type: "warning",
              text:
                data?.emailError ||
                "Could not send email automatically. Copy the link above and paste it into your other Chrome profile.",
            });
          }
        }
      } catch {
        setErrorMsg("Network error generating authorization link.");
      } finally {
        setIsGeneratingLink(false);
        setIsEmailingLink(false);
      }
    },
    []
  );

  const authorizeTargetId = authorizeTarget?.id || null;

  React.useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setCopiedLink(false);
    setEmailLinkNotice(null);
    setIsConnectedLive(false);

    const target = authorizeTargetRef.current;
    if (target) {
      const normalizedProvider = (
        PROVIDER_OPTIONS.some((p) => p.id === target.provider)
          ? target.provider
          : "gmail_oauth"
      ) as MailboxProvider;
      setProvider(normalizedProvider);
      setName(target.name);
      setEmail(target.email);
      setCreatedMailboxId(target.id);
      setConnectUrl("");
      setStep("authorize");
      void generateConnectLink(
        target.id,
        normalizedProvider,
        false,
        target.email
      );
    } else {
      setStep("provider");
      setProvider("gmail_oauth");
      setName("");
      setEmail("");
      setCreatedMailboxId(null);
      setConnectUrl("");
    }
  }, [isOpen, authorizeTargetId, generateConnectLink]);

  // Listen for live SSE / custom events AND poll status in case cross-profile auth happens without SSE
  React.useEffect(() => {
    if (!isOpen || step !== "authorize" || !createdMailboxId || isConnectedLive) {
      return;
    }

    const markConnected = () => {
      setIsConnectedLive(true);
      onCreatedRef.current();
    };

    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ mailboxId?: string }>).detail;
      if (detail?.mailboxId === createdMailboxId) {
        markConnected();
      }
    };
    window.addEventListener("mailbox:oauth-connected", handler);

    const pollTimer = setInterval(() => {
      fetch("/api/mailboxes", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          const found = Array.isArray(data?.mailboxes)
            ? data.mailboxes.find(
              (m: { id: string; status?: string }) => m.id === createdMailboxId
            )
            : null;
          if (found && found.status && found.status !== "pending_setup") {
            markConnected();
          }
        })
        .catch(() => { });
    }, 3000);

    return () => {
      window.removeEventListener("mailbox:oauth-connected", handler);
      clearInterval(pollTimer);
    };
  }, [isOpen, step, createdMailboxId, isConnectedLive]);

  if (!isOpen) return null;

  const handleProviderContinue = () => {
    setErrorMsg(null);
    setStep("details");
  };

  const handleSubmit = async (e: React.FormEvent, simulate = false) => {
    e.preventDefault();
    if (!selected.ready || !selected.connectPath) {
      setErrorMsg("This provider is not available.");
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/mailboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          purpose: "General Support",
          fromNameMode: "mailbox",
          provider,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed to save mailbox.");
        setIsSubmitting(false);
        return;
      }

      const mailboxId = data.mailbox.id as string;
      setCreatedMailboxId(mailboxId);
      onCreatedRef.current();

      if (simulate) {
        window.location.href = `${selected.connectPath}?mailboxId=${mailboxId}&simulate=true`;
        return;
      }

      setIsSubmitting(false);
      setStep("authorize");
      void generateConnectLink(mailboxId, provider, false, email);
    } catch {
      setErrorMsg("Network error creating mailbox connection.");
      setIsSubmitting(false);
    }
  };

  const handleCopyLink = async () => {
    if (!connectUrl) return;
    try {
      await navigator.clipboard.writeText(connectUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      setErrorMsg("Could not access clipboard. Select and copy the URL manually.");
    }
  };

  const stepLabel =
    step === "provider"
      ? "Step 1 of 3 · Select Email Provider"
      : step === "details"
        ? `Step 2 of 3 · ${selected.label}`
        : `Step 3 of 3 · Authorize ${email || selected.label}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Mail className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {authorizeTarget ? "Authorize Mailbox" : "Connect Mailbox"}
              </h2>
              <p className="text-xs text-slate-500">{stepLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {step === "provider" ? (
          <div className="mt-5 space-y-4">
            <div className="space-y-2">
              {PROVIDER_OPTIONS.map((opt) => {
                const isSelected = provider === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setProvider(opt.id)}
                    className={`w-full rounded-lg border p-3.5 text-left transition-all cursor-pointer ${isSelected
                        ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-600"
                        : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        {opt.label}
                      </span>
                      <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                        Ready
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600">
                      {opt.description}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={!selected.ready}
                onClick={handleProviderContinue}
              >
                Continue
              </Button>
            </div>
          </div>
        ) : step === "details" ? (
          <form onSubmit={(e) => handleSubmit(e, false)} className="mt-5 space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">
                Mailbox Display Name
              </label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Support Team or Billing"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">
                {selected.emailLabel}
              </label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="e.g., support@yourcompany.com"
                required
              />
              <p className="text-[11px] text-slate-500">
                Uses your mailbox name by default when replying. You can configure custom signatures, teams, and routing after connecting.
              </p>
            </div>

            <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-[11px] text-blue-900 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-blue-800">
                <ShieldCheck className="h-3.5 w-3.5 text-blue-600" />
                <span>Next Step: Authorize in Any Chrome Profile</span>
              </div>
              <p className="text-blue-800 leading-relaxed">
                After saving, you&apos;ll get a one-time authorization link you
                can copy into another Chrome profile (or authorize right here) so
                you never need to log into HelpDesk inside the mailbox&apos;s
                Chrome profile.
              </p>
            </div>

            {errorMsg && (
              <div className="rounded-md bg-red-50 p-2.5 text-xs text-red-600">
                {errorMsg}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setStep("provider")}
                disabled={isSubmitting}
              >
                Back
              </Button>
              <div className="flex flex-wrap items-center gap-2">
                {DEV_SIMULATION_ENABLED && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isSubmitting || !name || !email}
                    onClick={(e) => handleSubmit(e, true)}
                  >
                    Simulate Connection (Dev)
                  </Button>
                )}
                <Button type="submit" disabled={isSubmitting || !name || !email}>
                  <Plus className="h-3.5 w-3.5" />
                  <span>
                    {isSubmitting ? "Creating..." : "Create & Get Auth Link"}
                  </span>
                </Button>
              </div>
            </div>
          </form>
        ) : (
          <div className="mt-5 space-y-4">
            {isConnectedLive ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-center space-y-2">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <div className="text-sm font-bold text-emerald-950">
                  Mailbox Connected!
                </div>
                <p className="text-xs text-emerald-800 leading-relaxed">
                  <strong>{email}</strong> has been authorized and connected.
                  You can now close this window.
                </p>
                <div className="pt-2">
                  <Button type="button" size="sm" onClick={onClose}>
                    Done
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs space-y-1">
                  <div className="font-bold text-slate-900">
                    Waiting for {selected.label} Authorization
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    If <strong className="text-slate-900">{email}</strong> is
                    signed into a <strong>different Chrome profile</strong> or
                    someone else manages it, copy the one-time link below and
                    open it there. No HelpDesk login needed in that profile.
                  </p>
                </div>

                {/* One-time URL Box */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700">
                      One-Time Authorization Link (valid 24h)
                    </label>
                    {createdMailboxId && (
                      <button
                        type="button"
                        disabled={isGeneratingLink}
                        onClick={() =>
                          generateConnectLink(
                            createdMailboxId,
                            provider,
                            false,
                            email
                          )
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${isGeneratingLink ? "animate-spin" : ""}`}
                        />
                        <span>Regenerate</span>
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      readOnly
                      value={
                        isGeneratingLink
                          ? "Generating secure one-time authorization link..."
                          : connectUrl
                      }
                      onFocus={(e) => e.currentTarget.select()}
                      className="font-mono text-[11px] bg-slate-50"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!connectUrl || isGeneratingLink}
                      onClick={handleCopyLink}
                      className="shrink-0"
                    >
                      {copiedLink ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy Link</span>
                        </>
                      )}
                    </Button>
                  </div>
                </div>

                {emailLinkNotice && (
                  <div
                    className={`rounded-lg border p-2.5 text-xs ${emailLinkNotice.type === "success"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                        : "border-amber-200 bg-amber-50 text-amber-900"
                      }`}
                  >
                    {emailLinkNotice.text}
                  </div>
                )}

                {errorMsg && (
                  <div className="rounded-md bg-red-50 p-2.5 text-xs text-red-600">
                    {errorMsg}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    {createdMailboxId && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isEmailingLink || isGeneratingLink}
                        onClick={() =>
                          generateConnectLink(
                            createdMailboxId,
                            provider,
                            true,
                            email
                          )
                        }
                      >
                        {isEmailingLink ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        <span>Email Link to {email}</span>
                      </Button>
                    )}

                    {connectUrl && (
                      <Button type="button" size="sm" asChild>
                        <a
                          href={`${selected.connectPath}?connectToken=${encodeURIComponent(
                            connectUrl.split("/").pop() || ""
                          )}`}
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>Authorize in This Browser</span>
                        </a>
                      </Button>
                    )}
                  </div>

                  <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                    Close
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

"use client";

import * as React from "react";
import { Mail, Plus, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { MailboxProvider } from "@/db/schema/mailboxes";

interface ConnectMailboxModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: () => void;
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
    description: "1-click Google OAuth over HTTPS.",
    emailLabel: "Google Workspace / Gmail Address",
    ready: true,
    connectPath: "/api/mailboxes/connect/google",
  },
  {
    id: "outlook_oauth",
    label: "Microsoft 365 / Outlook",
    description: "Entra ID OAuth for Outlook, Hotmail, and shared mailboxes.",
    emailLabel: "Microsoft 365 / Outlook Address",
    ready: true,
    connectPath: "/api/mailboxes/connect/microsoft",
  },
  {
    id: "zoho_oauth",
    label: "Zoho Mail",
    description: "Zoho OAuth with multi-region data centers.",
    emailLabel: "Zoho Mail Address",
    ready: true,
    connectPath: "/api/mailboxes/connect/zoho",
  },
];

export function ConnectMailboxModal({
  isOpen,
  onClose,
  onCreated,
}: ConnectMailboxModalProps) {
  const [step, setStep] = React.useState<"provider" | "details">("provider");
  const [provider, setProvider] = React.useState<MailboxProvider>("gmail_oauth");
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [purpose, setPurpose] = React.useState("General Support");
  const [defaultTeamId, setDefaultTeamId] = React.useState("");
  const [fromNameMode, setFromNameMode] = React.useState("mailbox");
  const [availableTeams, setAvailableTeams] = React.useState<
    Array<{ id: string; name: string }>
  >([]);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const selected =
    PROVIDER_OPTIONS.find((p) => p.id === provider) || PROVIDER_OPTIONS[0];

  React.useEffect(() => {
    if (!isOpen) return;
    setStep("provider");
    setProvider("gmail_oauth");
    setErrorMsg(null);
    fetch("/api/teams")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.teams)) {
          setAvailableTeams(
            data.teams.map((t: { id: string; name: string }) => ({
              id: t.id,
              name: t.name,
            }))
          );
        }
      })
      .catch(() => { });
  }, [isOpen]);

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
          purpose,
          defaultTeamId: defaultTeamId || null,
          fromNameMode,
          provider,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed to create mailbox.");
        setIsSubmitting(false);
        return;
      }

      onCreated();
      onClose();
      const simQuery = simulate ? "&simulate=true" : "";
      window.location.href = `${selected.connectPath}?mailboxId=${data.mailbox.id}${simQuery}`;
    } catch {
      setErrorMsg("Network error creating mailbox.");
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white font-bold text-xs">
              <Mail className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {step === "provider"
                  ? "Connect a Mailbox"
                  : `Connect ${selected.label}`}
              </h2>
              <p className="text-[11px] text-slate-500">
                {step === "provider"
                  ? "Choose your OAuth email provider (Gmail, Outlook, or Zoho)."
                  : "Each mailbox gets an isolated OAuth connection and sync checkpoint."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="rounded-md border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
            {errorMsg}
          </div>
        )}

        {step === "provider" ? (
          <div className="space-y-3">
            <div className="space-y-2">
              {PROVIDER_OPTIONS.map((option) => {
                const isSelected = provider === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setProvider(option.id);
                      setErrorMsg(null);
                    }}
                    className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer ${isSelected
                      ? "border-blue-500 bg-blue-50/80 ring-1 ring-blue-200"
                      : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                      }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          {option.label}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 leading-relaxed">
                          {option.description}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                        Ready
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button type="button" size="sm" onClick={handleProviderContinue}>
                Continue
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Mailbox Display Name
              </label>
              <Input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. General Support or Billing Inquiries"
                required
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                {selected.emailLabel}
              </label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="e.g. support@company.com"
                required
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Purpose / Department
              </label>
              <Input
                type="text"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="e.g. Customer support, billing, sales"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Default Routing Team
                </label>
                <select
                  value={defaultTeamId}
                  onChange={(e) => setDefaultTeamId(e.target.value)}
                  className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                >
                  <option value="">Unassigned (All Team)</option>
                  {availableTeams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  From Name Mode
                </label>
                <select
                  value={fromNameMode}
                  onChange={(e) => setFromNameMode(e.target.value)}
                  className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                >
                  <option value="mailbox">Mailbox Name</option>
                  <option value="agent">Replying Agent Name</option>
                  <option value="custom">Custom Sender Name</option>
                </select>
              </div>
            </div>

            <div className="rounded-lg border border-blue-100 bg-blue-50/70 p-3 text-[11px] text-blue-900 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-blue-800">
                <ShieldCheck className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                <span>AES-256-GCM Secret Encryption:</span>
              </div>
              <p className="text-blue-700 leading-relaxed">
                OAuth tokens are encrypted at rest with unique 16-byte IVs before
                storage in Cloudflare D1.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isSubmitting}
                onClick={() => {
                  setStep("provider");
                  setErrorMsg(null);
                }}
              >
                Back
              </Button>
              <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSubmitting}
                  className="gap-1.5"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>
                    {isSubmitting
                      ? "Connecting..."
                      : provider === "gmail_oauth"
                        ? "Continue to Google OAuth"
                        : provider === "outlook_oauth"
                          ? "Continue to Microsoft OAuth"
                          : "Continue to Zoho OAuth"}
                  </span>
                </Button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

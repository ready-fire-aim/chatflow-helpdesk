"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Building2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Rocket,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function FirstRunSetupPage() {
  const router = useRouter();
  const [checking, setChecking] = React.useState(true);
  const [setupPasswordRequired, setSetupPasswordRequired] =
    React.useState(false);

  const [setupPassword, setSetupPassword] = React.useState("");
  const [showSetupPassword, setShowSetupPassword] = React.useState(false);
  const [workspaceName, setWorkspaceName] = React.useState("");
  const [adminName, setAdminName] = React.useState("");
  const [adminEmail, setAdminEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    fetch("/api/setup/first-run")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active) return;
        if (data?.initialized) {
          router.replace("/login");
          return;
        }
        setSetupPasswordRequired(Boolean(data?.setupPasswordRequired));
        setChecking(false);
      })
      .catch(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);

    try {
      const timezone =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

      const res = await fetch("/api/setup/first-run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          setupPassword: setupPasswordRequired ? setupPassword : undefined,
          workspaceName,
          adminName,
          adminEmail,
          password,
          timezone,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Unable to complete initial setup.");
        setSubmitting(false);
        return;
      }

      router.push(data.redirectUrl || "/inbox");
      router.refresh();
    } catch {
      setErrorMsg("Network error while initializing your workspace.");
      setSubmitting(false);
    }
  };

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-300">
        <div className="text-sm">Checking workspace setup status...</div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-4 py-12 text-slate-100">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-white p-8 text-slate-900 shadow-2xl space-y-6">
        <div className="flex flex-col items-center text-center space-y-3">
          <img
            src="/images/helpdesk-logo-light.png"
            alt="HelpDesk"
            width={120}
            height={80}
            className="h-10 w-[144px] object-cover object-center"
          />
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Set up your HelpDesk
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              Create your self-hosted workspace and first administrator account.
            </p>
          </div>
        </div>

        {errorMsg && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {setupPasswordRequired && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Setup Password
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <Input
                  type={showSetupPassword ? "text" : "password"}
                  required
                  value={setupPassword}
                  onChange={(e) => setSetupPassword(e.target.value)}
                  placeholder="Enter HELPDESK_SETUP_PASSWORD"
                  className="pl-9 pr-9"
                />
                <button
                  type="button"
                  onClick={() => setShowSetupPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label={
                    showSetupPassword
                      ? "Hide setup password"
                      : "Show setup password"
                  }
                >
                  {showSetupPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                The setup password you configured during Cloudflare deployment.
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Workspace Name
            </label>
            <div className="relative">
              <Building2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                type="text"
                required
                minLength={2}
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                placeholder="Acme Support"
                className="pl-9"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Administrator Name
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                type="text"
                required
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                placeholder="Jane Doe"
                className="pl-9"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Administrator Email
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                type="email"
                required
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="admin@company.com"
                className="pl-9"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Administrator Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                type={showPassword ? "text" : "password"}
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="pl-9 pr-9"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <Button
            type="submit"
            disabled={submitting}
            className="w-full gap-2 bg-blue-600 hover:bg-blue-700 text-white"
          >
            <Rocket className="h-4 w-4" />
            {submitting
              ? "Initializing Workspace..."
              : "Launch Self-Hosted HelpDesk"}
          </Button>
        </form>
      </div>
    </div>
  );
}

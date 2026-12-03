"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, Eye, EyeOff, Lock, Mail, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [showGoogleModal, setShowGoogleModal] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [infoMsg, setInfoMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    fetch("/api/setup/first-run")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data && data.initialized === false) {
          router.replace("/first-run");
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [router]);

  React.useEffect(() => {
    if (searchParams.get("reset") === "success") {
      setInfoMsg("Your password has been updated. Please sign in with your new password.");
    }
    if (searchParams.get("google_oauth") === "setup_required") {
      setShowGoogleModal(true);
    }
    const err = searchParams.get("error");
    if (
      err === "account_deactivated" ||
      err === "no_active_organization_membership"
    ) {
      setErrorMsg(
        "Your account has been deactivated by an administrator. Please contact your workspace admin."
      );
    } else if (err === "session_expired") {
      setErrorMsg("Your session has expired. Please sign in again to continue.");
    } else if (err === "workspace_suspended") {
      setErrorMsg(
        "This workspace is suspended. Please contact your administrator or restore your subscription."
      );
    } else if (err) {
      setErrorMsg(err.replace(/_/g, " "));
    }
  }, [searchParams]);

  const handleCredentialsLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Invalid email or password.");
        setSubmitting(false);
        return;
      }
      const targetUrl =
        searchParams.get("callbackUrl") || data.redirectUrl || "/inbox";
      router.push(targetUrl);
      router.refresh();
    } catch {
      setErrorMsg("Network error while signing in.");
      setSubmitting(false);
    }
  };

  const handleDevGooglePickerLogin = async (acctEmail: string) => {
    try {
      await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: acctEmail, password: "password123" }),
      });
    } catch {
      // ignore fallback
    }
    const targetUrl = searchParams.get("callbackUrl") || "/inbox";
    router.push(targetUrl);
    router.refresh();
  };

  const handleGoogleSignIn = () => {
    const callbackUrl = searchParams.get("callbackUrl");
    const params = new URLSearchParams({ mode: "login" });
    if (
      callbackUrl &&
      callbackUrl.startsWith("/") &&
      !callbackUrl.startsWith("//")
    ) {
      params.set("callbackUrl", callbackUrl);
    }
    window.location.href = `/api/auth/google?${params.toString()}`;
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-900 px-4 py-12 text-slate-100">
      <div className="w-full max-w-md rounded-xl border border-slate-800 bg-white p-7 text-slate-900 shadow-2xl">
        {/* Brand Logo */}
        <div className="mb-4 flex justify-center">
          <img
            src="/images/helpdesk-logo-light.png"
            alt="HelpDesk"
            width={120}
            height={80}
            className="h-10 w-[144px] object-cover object-center"
          />
        </div>

        {/* Brand Header */}
        <div className="flex items-center gap-2.5">
          <div>
            <h1 className="text-base font-bold text-slate-900">
              Sign in to HelpDesk
            </h1>
            <p className="text-[11px] text-slate-500">
              Enter your email and password to access your workspace
            </p>
          </div>
        </div>



        {/* Email & Password Only — Organization is resolved automatically from user's account */}
        <form onSubmit={handleCredentialsLogin} className="space-y-4 my-5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Email Address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="pl-8"
                required
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="block text-xs font-medium text-slate-700">
                Password
              </label>
              <Link
                href={
                  email.trim()
                    ? `/forgot-password?email=${encodeURIComponent(email.trim())}`
                    : "/forgot-password"
                }
                className="text-[11px] font-medium text-blue-600 hover:underline"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
              <Input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="pl-8 pr-9"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {infoMsg && (
            <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {errorMsg}
            </div>
          )}

          <Button
            type="submit"
            size="lg"
            disabled={submitting}
            className="w-full gap-1.5"
          >
            <Lock className="h-3.5 w-3.5" />
            <span>{submitting ? "Signing in..." : "Log In"}</span>
          </Button>
        </form>


        <div className="my-5 flex items-center gap-3 text-[11px] uppercase tracking-wider text-slate-400">
          <div className="h-px flex-1 bg-slate-200" />
          <span>or sign in Google</span>
          <div className="h-px flex-1 bg-slate-200" />
        </div>
        {/* Google Sign-In Button */}
        <div className="mt-6">
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={handleGoogleSignIn}
            className="w-full justify-center gap-2.5 border-slate-300 font-semibold text-slate-800 hover:bg-slate-50"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            <span>Sign in with Google</span>
          </Button>
        </div>
        <div className="mt-6 pt-5 border-t border-slate-100 text-center space-y-3">
          <p className="text-xs text-slate-500">
            Don&apos;t have an account yet?
          </p>
          <Link href="/register" className="block">
            <Button
              type="button"
              variant="outline"
              className="w-full border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-xs py-2"
            >
              Create an Account
            </Button>
          </Link>
        </div>
      </div>

      {/* Google OAuth Interactive Account Picker / .env.local Setup Modal */}
      {showGoogleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2">
                <svg className="h-5 w-5" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                <h2 className="text-sm font-bold text-slate-900">
                  Choose a Google Account
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowGoogleModal(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <p className="text-xs text-slate-600 leading-relaxed">
                Google OAuth credentials (<code>GOOGLE_CLIENT_ID</code> and{" "}
                <code>GOOGLE_CLIENT_SECRET</code>) are not configured in{" "}
                <code>.env.local</code> yet. Configure them to sign in with Google,
                or sign in below using your registered email and password.
              </p>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => setShowGoogleModal(false)}
              >
                Close
              </Button>
            </div>

            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                <span>Using Local Dev Google Picker</span>
              </div>
              <p className="text-amber-800 leading-relaxed">
                To redirect to live <code>accounts.google.com</code>, paste your real{" "}
                <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in{" "}
                <code>.env.local</code> with callback URL:{" "}
                <code className="font-semibold">
                  http://localhost:3000/api/auth/google/callback
                </code>
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function LoginPage() {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-slate-900" />}>
      <LoginContent />
    </React.Suspense>
  );
}

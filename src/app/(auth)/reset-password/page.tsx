"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function ResetPasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";

  const [verifying, setVerifying] = React.useState(true);
  const [tokenValid, setTokenValid] = React.useState(false);
  const [tokenEmail, setTokenEmail] = React.useState<string | null>(null);
  const [tokenError, setTokenError] = React.useState<string | null>(null);

  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [completed, setCompleted] = React.useState(false);

  React.useEffect(() => {
    let active = true;

    async function verifyToken() {
      if (!token) {
        setTokenValid(false);
        setTokenError("Missing password reset token.");
        setVerifying(false);
        return;
      }
      try {
        const res = await fetch(
          `/api/auth/reset-password?token=${encodeURIComponent(token)}`
        );
        const data = await res.json();
        if (!active) return;
        if (!res.ok || !data.valid) {
          setTokenValid(false);
          setTokenError(
            data.error || "This password reset link is invalid or has expired."
          );
        } else {
          setTokenValid(true);
          setTokenEmail(data.email || null);
        }
      } catch {
        if (!active) return;
        setTokenValid(false);
        setTokenError("Could not verify password reset link. Please try again.");
      } finally {
        if (active) setVerifying(false);
      }
    }

    verifyToken();
    return () => {
      active = false;
    };
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (password.length < 8) {
      setErrorMsg("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password, confirmPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed to reset password.");
        setSubmitting(false);
        return;
      }

      setCompleted(true);
      setTimeout(() => {
        router.push("/login?reset=success");
      }, 1500);
    } catch {
      setErrorMsg("Network error while resetting your password.");
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-900 px-4 py-12 text-slate-100">
      <div className="w-full max-w-md rounded-xl border border-slate-800 bg-white p-7 text-slate-900 shadow-2xl space-y-5">
        <div className="flex justify-center">
          <img
            src="/images/helpdesk-logo-light.png"
            alt="HelpDesk"
            width={120}
            height={80}
            className="h-10 w-[144px] object-cover object-center"
          />
        </div>

        <div>
          <h1 className="text-base font-bold text-slate-900">
            Set a new password
          </h1>
          <p className="text-[11px] text-slate-500">
            {tokenEmail
              ? `Resetting password for ${tokenEmail}`
              : "Choose a strong password for your account"}
          </p>
        </div>

        {verifying ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
            <span>Verifying your reset link...</span>
          </div>
        ) : completed ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-emerald-900">
                  Password updated
                </p>
                <p>
                  Your password has been reset successfully. Redirecting you to
                  sign in...
                </p>
              </div>
            </div>
            <Link href="/login?reset=success" className="block">
              <Button type="button" size="lg" className="w-full">
                Continue to Sign In
              </Button>
            </Link>
          </div>
        ) : !tokenValid ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-500 mt-0.5" />
              <span>
                {tokenError ||
                  "This password reset link is invalid or has expired."}
              </span>
            </div>
            <Link href="/forgot-password" className="block">
              <Button type="button" size="lg" className="w-full">
                Request a New Reset Link
              </Button>
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {errorMsg && (
              <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-500 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                New Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className="pl-8 pr-9"
                  required
                  minLength={8}
                  autoFocus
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

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Confirm New Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  type={showConfirmPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="pl-8 pr-9"
                  required
                  minLength={8}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={
                    showConfirmPassword
                      ? "Hide confirm password"
                      : "Show confirm password"
                  }
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showConfirmPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <Button
              type="submit"
              size="lg"
              disabled={submitting}
              className="w-full gap-1.5 cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>{submitting ? "Updating Password..." : "Reset Password"}</span>
            </Button>
          </form>
        )}

        <div className="pt-4 border-t border-slate-100 text-center">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Sign In</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-slate-900" />}>
      <ResetPasswordContent />
    </React.Suspense>
  );
}

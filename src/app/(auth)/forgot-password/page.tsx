"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Mail,
  Send,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function ForgotPasswordContent() {
  const searchParams = useSearchParams();
  const initialEmail = searchParams.get("email") || "";

  const [email, setEmail] = React.useState(initialEmail);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Unable to send password reset email.");
        setSubmitting(false);
        return;
      }
      setSuccessMsg(
        data.message ||
          "If an account exists for that email address, we've sent a password reset link."
      );
    } catch {
      setErrorMsg("Network error while requesting a password reset.");
    } finally {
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
            Forgot your password?
          </h1>
          <p className="text-[11px] text-slate-500">
            Enter your email and we&apos;ll send you a password reset link
          </p>
        </div>

        {errorMsg && (
          <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-500 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-emerald-900">
                  Check your inbox
                </p>
                <p className="leading-relaxed">{successMsg}</p>
                <p className="text-[11px] text-emerald-700">
                  The link expires in 60 minutes. Check your spam folder if you
                  don&apos;t see it within a minute.
                </p>
              </div>
            </div>

            <Link href="/login" className="block">
              <Button type="button" size="lg" className="w-full gap-1.5">
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Sign In</span>
              </Button>
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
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
                  autoFocus
                />
              </div>
            </div>

            <Button
              type="submit"
              size="lg"
              disabled={submitting}
              className="w-full gap-1.5 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{submitting ? "Sending Reset Link..." : "Send Reset Link"}</span>
            </Button>
          </form>
        )}

        <div className="pt-4 border-t border-slate-100 text-center">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Return to Sign In</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function ForgotPasswordPage() {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-slate-900" />}>
      <ForgotPasswordContent />
    </React.Suspense>
  );
}

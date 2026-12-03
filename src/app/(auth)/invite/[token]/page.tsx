"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

function InviteAcceptanceContent() {
  const router = useRouter();
  const params = useParams<{ token: string }>();
  const searchParams = useSearchParams();

  const invitedEmail = searchParams.get("email") || "";
  const invitedRole = searchParams.get("role") || "Support Agent";
  const invitedOrg = searchParams.get("org") || "Workspace";
  const invitedBy = searchParams.get("inviter") || "Workspace Administrator";
  const allowedMailboxes = (searchParams.get("mailboxes") || "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);

  const [fullName, setFullName] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match. Please confirm your password.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/team/accept-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: params.token,
          fullName,
          password,
          email: invitedEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to accept invitation.");
        setSubmitting(false);
        return;
      }
      router.push("/inbox");
      router.refresh();
    } catch {
      setError("Network error while activating account.");
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-900 px-4 py-10 text-slate-100">
      <div className="w-full max-w-lg rounded-xl border border-slate-800 bg-white p-7 text-slate-900 shadow-2xl">
        {/* Top Brand + Invite Badge */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-sm font-bold text-white">
              HS
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900">
                Accept Team Invitation
              </h1>
              <p className="text-[11px] text-slate-500">
                Opened from the invitation email sent to {invitedEmail}
              </p>
            </div>
          </div>
          <Badge variant="success">Valid Invite Link</Badge>
        </div>

        {/* Invitation Summary Banner */}
        <div className="mt-5 rounded-lg border border-blue-200 bg-blue-50/70 p-4 text-xs text-slate-800 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-bold text-blue-950">
              <Building2 className="h-4 w-4 text-blue-600" />
              <span>{invitedOrg}</span>
            </div>
            <span className="rounded bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white">
              Role: {invitedRole}
            </span>
          </div>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            <strong>{invitedBy}</strong> invited you to collaborate on customer conversations. Once you set your password below, your account will be activated with access to:
          </p>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {allowedMailboxes.map((mb) => (
              <span
                key={mb}
                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-medium text-blue-800"
              >
                <Mail className="h-3 w-3 text-blue-500" />
                {mb}
              </span>
            ))}
          </div>
        </div>

        {/* Option 1: Google Workspace Sign-In */}
        <div className="mt-5">
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={() => {
              window.location.href = "/api/auth/google?mode=invite";
            }}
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
            <span>Accept & Join with Google ({invitedEmail})</span>
          </Button>
        </div>

        <div className="my-4 flex items-center gap-3 text-[11px] uppercase tracking-wider text-slate-400">
          <div className="h-px flex-1 bg-slate-200" />
          <span>or configure your password</span>
          <div className="h-px flex-1 bg-slate-200" />
        </div>

        {/* Option 2: Set Name & Password */}
        <form onSubmit={handleAcceptInvite} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Invited Work Email (Locked to Invitation)
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
              <Input
                type="email"
                value={invitedEmail}
                readOnly
                className="bg-slate-100 pl-8 font-medium text-slate-600 cursor-not-allowed"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Your Full Name
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
              <Input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Enter your full name"
                className="pl-8"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Create Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min. 8 characters"
                  className="pl-8"
                  minLength={8}
                  required
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Confirm Password
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
                <Input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat password"
                  className="pl-8"
                  minLength={8}
                  required
                />
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>
                Token: <code className="text-slate-800">{params.token}</code>
              </span>
            </div>
            <span className="text-[10px] text-slate-400">
              Single-use · Expires in 7d
            </span>
          </div>

          <Button type="submit" size="lg" className="w-full gap-1.5">
            <CheckCircle2 className="h-4 w-4" />
            <span>Save Password & Join {invitedOrg}</span>
            <ArrowRight className="h-4 w-4" />
          </Button>
        </form>

        <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500">
          <span>Already set your password?</span>
          <Link
            href="/login"
            className="font-semibold text-blue-600 hover:underline"
          >
            Go to Sign In →
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function AcceptTeamInvitationPage() {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-slate-900" />}>
      <InviteAcceptanceContent />
    </React.Suspense>
  );
}

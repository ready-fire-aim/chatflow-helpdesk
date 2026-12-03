"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Building2,
  Clock,
  Globe,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TIMEZONES } from "@/lib/timezones";

export default function OnboardingWorkspacePage() {
  const router = useRouter();
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [timezone, setTimezone] = React.useState("UTC");

  const [submitting, setSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // Group timezones by category
  const groupedTimezones = React.useMemo(() => {
    const map = new Map<string, typeof TIMEZONES>();
    for (const tz of TIMEZONES) {
      if (!map.has(tz.group)) map.set(tz.group, []);
      map.get(tz.group)!.push(tz);
    }
    return Array.from(map.entries());
  }, []);

  const handleNameChange = (val: string) => {
    setName(val);
    if (!slugEdited) {
      const generated = val
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      setSlug(generated || "support");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg("Please enter a workspace name.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/onboarding/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim(),
          timezone,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed to create workspace.");
        setSubmitting(false);
        return;
      }

      router.push(data.redirectUrl || "/inbox");
      router.refresh();
    } catch {
      setErrorMsg("Network error while creating workspace.");
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      {/* Top Header */}
      <header className="border-b border-slate-800 bg-slate-950/80 backdrop-blur-md px-6 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-blue-600 flex items-center justify-center text-white font-bold">
              <Bot className="h-5 w-5" />
            </div>
            <span className="font-extrabold text-base tracking-tight text-white">
              HelpDesk<span className="text-blue-500">.ai</span>
            </span>
          </Link>
          <div className="text-xs text-slate-400 font-medium">
            Step 2 of 2: <span className="text-white font-semibold">Create Workspace</span>
          </div>
        </div>
      </header>

      {/* Main Form */}
      <main className="flex-1 max-w-lg mx-auto w-full px-4 sm:px-6 py-12 flex flex-col justify-center">
        <div className="w-full rounded-2xl border border-slate-800 bg-white p-8 text-slate-900 shadow-2xl space-y-6">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[11px] font-semibold border border-blue-200 mb-2">
              <Sparkles className="h-3 w-3" />
              Final Step
            </div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              Name your support workspace
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              This will be your team&apos;s support headquarters. You can invite agents and connect mailboxes inside.
            </p>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-500 mt-0.5" />
              <span className="leading-relaxed">{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Workspace Name */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">
                Brand / Workspace Name
              </label>
              <div className="relative">
                <Building2 className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  type="text"
                  required
                  placeholder="e.g. Acme Support"
                  value={name}
                  onChange={(e) => handleNameChange(e.target.value)}
                  className="pl-9 text-xs h-10 border-slate-200 focus-visible:ring-blue-600"
                />
              </div>
            </div>

            {/* URL Slug */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">
                Workspace URL Identifier
              </label>
              <div className="relative">
                <Globe className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  type="text"
                  required
                  placeholder="acme-support"
                  value={slug}
                  onChange={(e) => {
                    setSlug(e.target.value);
                    setSlugEdited(true);
                  }}
                  className="pl-9 text-xs h-10 border-slate-200 font-mono focus-visible:ring-blue-600"
                />
              </div>
              <p className="text-[11px] text-slate-400">
                Used for your public help center: <code>/help/{slug || "workspace"}</code>
              </p>
            </div>

            {/* Timezone Dropdown */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">
                Default Workspace Timezone
              </label>
              <div className="relative">
                <Clock className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-md text-xs bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {groupedTimezones.map(([group, tzList]) => (
                    <optgroup key={group} label={group}>
                      {tzList.map((tz) => (
                        <option key={tz.value} value={tz.value}>
                          {tz.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <p className="text-[11px] text-slate-400">
                Determines business hours and SLA calculation schedules.
              </p>
            </div>

            <Button
              type="submit"
              disabled={submitting}
              className="w-full bg-blue-600 hover:bg-blue-500 text-white font-semibold h-11 text-xs rounded-xl shadow-lg shadow-blue-600/25 mt-3 cursor-pointer gap-2"
            >
              {submitting ? "Provisioning Workspace..." : "Launch Support Workspace"}
              <ArrowRight className="h-4 w-4" />
            </Button>
          </form>
        </div>
      </main>
    </div>
  );
}


"use client";

import * as React from "react";
import { Bell, CheckCircle2, Clock, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface EventChannelPreference {
  inApp: boolean;
  email: boolean;
  push: boolean;
}

export interface NotificationPreferencesData {
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  eventPreferences: Record<string, EventChannelPreference>;
}

const EVENT_ROWS: Array<{
  key: string;
  label: string;
  description: string;
}> = [
  {
    key: "new_conversation",
    label: "New Conversations",
    description: "When a new customer email or ticket arrives in a permitted mailbox.",
  },
  {
    key: "assigned",
    label: "Assigned to You",
    description: "When a conversation is assigned or reassigned to you.",
  },
  {
    key: "mentioned",
    label: "@Mentions in Notes",
    description: "When a teammate mentions you inside a private internal note.",
  },
  {
    key: "customer_reply",
    label: "Customer Replies",
    description: "When a customer replies to an existing or assigned ticket.",
  },
  {
    key: "sla_warning",
    label: "SLA At-Risk Warnings",
    description: "When a ticket approaches an SLA response or resolution deadline.",
  },
  {
    key: "sla_breach",
    label: "SLA Breaches",
    description: "When an SLA target is breached.",
  },
  {
    key: "mailbox_error",
    label: "Mailbox Sync Alerts",
    description: "When a connected mailbox needs re-authentication or encounters a sync error.",
  },
];

const DEFAULT_PREFS: NotificationPreferencesData = {
  quietHoursEnabled: false,
  quietHoursStart: "22:00",
  quietHoursEnd: "08:00",
  eventPreferences: {
    new_conversation: { inApp: true, email: false, push: true },
    assigned: { inApp: true, email: false, push: true },
    mentioned: { inApp: true, email: false, push: true },
    customer_reply: { inApp: true, email: false, push: true },
    sla_warning: { inApp: true, email: false, push: true },
    sla_breach: { inApp: true, email: false, push: true },
    mailbox_error: { inApp: true, email: false, push: true },
  },
};

interface NotificationPreferencesModalProps {
  open: boolean;
  timezoneLabel?: string;
  initialPreferences?: Partial<NotificationPreferencesData> | null;
  onClose: () => void;
  onSaved?: (saved: NotificationPreferencesData) => void;
}

function mergeWithDefaultPrefs(
  raw?: Partial<NotificationPreferencesData> | null
): NotificationPreferencesData {
  const mergedEvents: Record<string, EventChannelPreference> = {};
  for (const row of EVENT_ROWS) {
    const def = DEFAULT_PREFS.eventPreferences[row.key];
    const incoming = raw?.eventPreferences?.[row.key];
    mergedEvents[row.key] = {
      inApp: incoming?.inApp ?? def.inApp,
      email: incoming?.email ?? def.email,
      push: incoming?.push ?? def.push,
    };
  }
  return {
    quietHoursEnabled: Boolean(raw?.quietHoursEnabled),
    quietHoursStart: raw?.quietHoursStart || "22:00",
    quietHoursEnd: raw?.quietHoursEnd || "08:00",
    eventPreferences: mergedEvents,
  };
}

export function NotificationPreferencesModal({
  open,
  timezoneLabel,
  initialPreferences,
  onClose,
  onSaved,
}: NotificationPreferencesModalProps) {
  const [prefs, setPrefs] = React.useState<NotificationPreferencesData>(() =>
    mergeWithDefaultPrefs(initialPreferences)
  );
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [savedNotice, setSavedNotice] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setSavedNotice(false);
    setPrefs(mergeWithDefaultPrefs(initialPreferences));

    let active = true;
    setLoading(true);
    fetch("/api/notifications")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.preferences) return;
        setPrefs(mergeWithDefaultPrefs(data.preferences));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, initialPreferences]);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const toggleChannel = (
    eventKey: string,
    channel: keyof EventChannelPreference
  ) => {
    setSavedNotice(false);
    setPrefs((prev) => ({
      ...prev,
      eventPreferences: {
        ...prev.eventPreferences,
        [eventKey]: {
          ...prev.eventPreferences[eventKey],
          [channel]: !prev.eventPreferences[eventKey]?.[channel],
        },
      },
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    setSavedNotice(false);
    try {
      const res = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_preferences",
          quietHoursEnabled: prefs.quietHoursEnabled,
          quietHoursStart: prefs.quietHoursStart,
          quietHoursEnd: prefs.quietHoursEnd,
          eventPreferences: prefs.eventPreferences,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || "Failed to save notification preferences.");
        return;
      }
      const next = mergeWithDefaultPrefs(data.preferences || prefs);
      setPrefs(next);
      setSavedNotice(true);
      onSaved?.(next);
    } catch {
      setErrorMsg("Network error while saving notification preferences.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-100 text-blue-700">
              <Bell className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Notification Preferences &amp; Quiet Hours
              </h2>
              <p className="text-xs text-slate-500">
                Choose how you get notified per event and when email/push alerts should pause.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[75vh] overflow-y-auto p-5 space-y-5">
          {/* Quiet Hours Card */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-2.5">
                <Clock className="h-4 w-4 text-slate-500 mt-0.5 shrink-0" />
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    Quiet Hours
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Pause email and mobile push notifications during off-hours
                    {timezoneLabel ? ` (${timezoneLabel})` : ""}. In-app notifications stay in your bell feed.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSavedNotice(false);
                  setPrefs((prev) => ({
                    ...prev,
                    quietHoursEnabled: !prev.quietHoursEnabled,
                  }));
                }}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition-colors cursor-pointer",
                  prefs.quietHoursEnabled
                    ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                    : "bg-slate-200 text-slate-700"
                )}
              >
                {prefs.quietHoursEnabled ? "Enabled" : "Off"}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Start Time
                </label>
                <input
                  type="time"
                  value={prefs.quietHoursStart}
                  disabled={!prefs.quietHoursEnabled}
                  onChange={(e) => {
                    setSavedNotice(false);
                    setPrefs((prev) => ({
                      ...prev,
                      quietHoursStart: e.target.value || "22:00",
                    }));
                  }}
                  className="w-full h-9 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-800 disabled:bg-slate-100 disabled:text-slate-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  End Time
                </label>
                <input
                  type="time"
                  value={prefs.quietHoursEnd}
                  disabled={!prefs.quietHoursEnabled}
                  onChange={(e) => {
                    setSavedNotice(false);
                    setPrefs((prev) => ({
                      ...prev,
                      quietHoursEnd: e.target.value || "08:00",
                    }));
                  }}
                  className="w-full h-9 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-800 disabled:bg-slate-100 disabled:text-slate-400"
                />
              </div>
            </div>
          </div>

          {/* Per-Event Channels Matrix */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-800">
                Notification Channels by Event
              </h3>
              {loading && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                  <RefreshCw className="h-3 w-3 animate-spin" />
                  Loading...
                </span>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 overflow-hidden">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                    <th className="p-2.5 font-semibold">Event</th>
                    <th className="p-2.5 text-center font-semibold w-20">In-App</th>
                    <th className="p-2.5 text-center font-semibold w-20">Email</th>
                    <th className="p-2.5 text-center font-semibold w-20">Push</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {EVENT_ROWS.map((row) => {
                    const ch = prefs.eventPreferences[row.key] || {
                      inApp: true,
                      email: false,
                      push: true,
                    };
                    return (
                      <tr key={row.key} className="hover:bg-slate-50/60">
                        <td className="p-2.5">
                          <div className="font-semibold text-slate-900">
                            {row.label}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {row.description}
                          </div>
                        </td>
                        <td className="p-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(ch.inApp)}
                            onChange={() => toggleChannel(row.key, "inApp")}
                            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                            aria-label={`${row.label} In-App`}
                          />
                        </td>
                        <td className="p-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(ch.email)}
                            onChange={() => toggleChannel(row.key, "email")}
                            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                            aria-label={`${row.label} Email`}
                          />
                        </td>
                        <td className="p-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(ch.push)}
                            onChange={() => toggleChannel(row.key, "push")}
                            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                            aria-label={`${row.label} Push`}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          {savedNotice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>Notification preferences and quiet hours saved.</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3">
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button size="sm" onClick={handleSave} disabled={saving || loading}>
            {saving ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 animate-spin mr-1.5" />
                Saving...
              </>
            ) : (
              "Save Preferences"
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}

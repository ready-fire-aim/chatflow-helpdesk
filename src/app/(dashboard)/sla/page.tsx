"use client";

import * as React from "react";
import {
  Calendar,
  Clock,
  Plus,
  Save,
  ShieldAlert,
  Timer,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { useWorkspace } from "@/components/providers/workspace-provider";
import { getCached, invalidateCached, setCached } from "@/lib/client-cache";
import { getGroupedTimezones, getTimezoneLabel } from "@/lib/timezones";

interface SlaPolicyItem {
  id: string;
  name: string;
  description?: string | null;
  priorityOrder: number;
  pauseWhenPending: boolean;
  isActive: boolean;
  firstResponseMinutes: number;
  nextResponseMinutes: number;
  resolutionMinutes: number;
  firstResponseLabel: string;
  nextResponseLabel: string;
  resolutionLabel: string;
  calendarName: string;
  timezone: string;
  timezoneLabel?: string;
  pauseRule: string;
}

interface HolidayItem {
  id: string;
  name: string;
  holidayDate: string;
  isRecurringAnnually: boolean;
}

export default function SlaManagementPage() {
  const { refreshCounts } = useWorkspace();
  const groupedTimezones = React.useMemo(() => getGroupedTimezones(), []);
  const [policies, setPolicies] = React.useState<SlaPolicyItem[]>([]);
  const [calendarName, setCalendarName] = React.useState(
    "US Eastern Business Hours (Mon–Fri, 9 AM – 5 PM)"
  );
  const [timezone, setTimezone] = React.useState("America/New_York");
  const [is24x7, setIs24x7] = React.useState(false);
  const [startTime, setStartTime] = React.useState("09:00");
  const [endTime, setEndTime] = React.useState("17:00");
  const [holidays, setHolidays] = React.useState<HolidayItem[]>([]);

  const [showNewPolicyForm, setShowNewPolicyForm] = React.useState(false);
  const [showCalendarForm, setShowCalendarForm] = React.useState(false);

  // New Policy form fields
  const [newName, setNewName] = React.useState("");
  const [newFirstMins, setNewFirstMins] = React.useState(120);
  const [newNextMins, setNewNextMins] = React.useState(240);
  const [newResMins, setNewResMins] = React.useState(480);
  const [newPausePending, setNewPausePending] = React.useState(true);
  const [isSavingPolicy, setIsSavingPolicy] = React.useState(false);

  // New Holiday form fields
  const [holidayName, setHolidayName] = React.useState("");
  const [holidayDate, setHolidayDate] = React.useState("");
  const [isSavingCalendar, setIsSavingCalendar] = React.useState(false);

  const applySlaPayload = React.useCallback((data: any) => {
    if (!data) return;
    if (Array.isArray(data.policies)) {
      setPolicies(data.policies);
    }
    if (data.businessHours) {
      setCalendarName(data.businessHours.name);
      setTimezone(data.businessHours.timezone);
      setIs24x7(Boolean(data.businessHours.is24x7));
    }
    if (Array.isArray(data.intervals) && data.intervals.length > 0) {
      setStartTime(data.intervals[0].startTime || "09:00");
      setEndTime(data.intervals[0].endTime || "17:00");
    }
    if (Array.isArray(data.holidays)) {
      setHolidays(data.holidays);
    }
  }, []);

  const loadSlaData = React.useCallback(
    (options?: { force?: boolean }) => {
      const cacheKey = "sla_config";
      if (options?.force) {
        invalidateCached(cacheKey);
      }
      const cached = !options?.force ? getCached<any>(cacheKey, 20_000) : null;
      if (cached) {
        applySlaPayload(cached.data);
        if (cached.isFresh) return;
      }
      fetch("/api/sla")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!data) return;
          setCached(cacheKey, data);
          applySlaPayload(data);
        })
        .catch(() => {});
    },
    [applySlaPayload]
  );

  React.useEffect(() => {
    loadSlaData();
  }, [loadSlaData]);

  const handleCreatePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setIsSavingPolicy(true);
    try {
      const res = await fetch("/api/sla", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName.trim(),
          firstResponseMinutes: Number(newFirstMins),
          nextResponseMinutes: Number(newNextMins),
          resolutionMinutes: Number(newResMins),
          pauseWhenPending: newPausePending,
        }),
      });
      if (res.ok) {
        setNewName("");
        setShowNewPolicyForm(false);
        loadSlaData({ force: true });
        refreshCounts();
      }
    } finally {
      setIsSavingPolicy(false);
    }
  };

  const handleDeletePolicy = async (id: string) => {
    await fetch(`/api/sla?policyId=${encodeURIComponent(id)}`, {
      method: "DELETE",
    }).catch(() => {});
    loadSlaData({ force: true });
    refreshCounts();
  };

  const handleSaveBusinessHours = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingCalendar(true);
    try {
      await fetch("/api/sla", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_business_hours",
          name: calendarName,
          timezone,
          is24x7,
          startTime,
          endTime,
        }),
      });
      loadSlaData({ force: true });
    } finally {
      setIsSavingCalendar(false);
    }
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holidayName.trim() || !holidayDate.trim()) return;
    const res = await fetch("/api/sla", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "add_holiday",
        name: holidayName.trim(),
        holidayDate: holidayDate.trim(),
        isRecurringAnnually: true,
      }),
    });
    if (res.ok) {
      setHolidayName("");
      setHolidayDate("");
      loadSlaData({ force: true });
    }
  };

  const handleDeleteHoliday = async (id: string) => {
    await fetch(`/api/sla?holidayId=${encodeURIComponent(id)}`, {
      method: "DELETE",
    }).catch(() => {});
    loadSlaData({ force: true });
  };

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto bg-slate-50 p-6">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              SLA Management & Business Hours Calendars
            </h1>
            <p className="text-xs text-slate-500">
              Business-hours-aware first response, next response, and resolution targets with configurable 75% / 90% / 100% escalations and immutable policy snapshots.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setShowCalendarForm((prev) => !prev);
                setShowNewPolicyForm(false);
              }}
            >
              <Calendar className="h-3.5 w-3.5 text-blue-600" />
              {showCalendarForm
                ? "Close Business Hours"
                : "Business Hours & Holidays"}
            </Button>
            <Button
              onClick={() => {
                setShowNewPolicyForm((prev) => !prev);
                setShowCalendarForm(false);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              {showNewPolicyForm ? "Cancel" : "New SLA Policy"}
            </Button>
          </div>
        </div>

        {/* Interactive Business Hours & Holidays Configuration Panel */}
        {showCalendarForm && (
          <div className="grid grid-cols-1 gap-5 rounded-xl border border-blue-200 bg-white p-5 shadow-xs lg:grid-cols-2">
            <form onSubmit={handleSaveBusinessHours} className="space-y-3">
              <div className="border-b border-slate-100 pb-2">
                <h2 className="text-sm font-bold text-slate-900">
                  Business Hours Schedule (<code>business_hours</code>)
                </h2>
                <p className="text-[11px] text-slate-500">
                  SLA timers only count elapsed minutes inside active working intervals.
                </p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Calendar Name
                </label>
                <Input
                  value={calendarName}
                  onChange={(e) => setCalendarName(e.target.value)}
                  className="h-8 text-xs"
                  required
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Timezone
                  </label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="flex h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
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
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Start (Mon–Fri)
                  </label>
                  <Input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    End (Mon–Fri)
                  </label>
                  <Input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={is24x7}
                  onChange={(e) => setIs24x7(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                <span>24x7 Support Coverage (ignore weekday hours)</span>
              </label>
              <Button type="submit" size="sm" disabled={isSavingCalendar}>
                <Save className="h-3.5 w-3.5 mr-1" />
                {isSavingCalendar ? "Saving..." : "Save Business Hours"}
              </Button>
            </form>

            <div className="space-y-3">
              <div className="border-b border-slate-100 pb-2">
                <h2 className="text-sm font-bold text-slate-900">
                  Holiday Exclusions (<code>business_holidays</code>)
                </h2>
                <p className="text-[11px] text-slate-500">
                  SLA countdowns pause automatically on configured holidays.
                </p>
              </div>
              <form onSubmit={handleAddHoliday} className="flex items-center gap-2">
                <Input
                  value={holidayName}
                  onChange={(e) => setHolidayName(e.target.value)}
                  placeholder="Holiday name (e.g. New Year's Day)"
                  className="h-8 text-xs"
                  required
                />
                <Input
                  type="date"
                  value={holidayDate}
                  onChange={(e) => setHolidayDate(e.target.value)}
                  className="h-8 w-40 text-xs"
                  required
                />
                <Button type="submit" size="sm">
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </Button>
              </form>
              <div className="max-h-36 divide-y divide-slate-100 overflow-y-auto">
                {holidays.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-400">
                    No holidays added yet.
                  </p>
                ) : (
                  holidays.map((h) => (
                    <div
                      key={h.id}
                      className="flex items-center justify-between py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-800">
                          {h.name}
                        </span>{" "}
                        <span className="text-slate-500">({h.holidayDate})</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteHoliday(h.id)}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Interactive New SLA Policy Form */}
        {showNewPolicyForm && (
          <form
            onSubmit={handleCreatePolicy}
            className="rounded-xl border border-blue-200 bg-white p-5 shadow-xs space-y-4"
          >
            <div className="border-b border-slate-100 pb-2">
              <h2 className="text-sm font-bold text-slate-900">
                Create New SLA Policy (<code>sla_policies</code> +{" "}
                <code>sla_targets</code>)
              </h2>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Policy Name
                </label>
                <Input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Enterprise VIP SLA"
                  className="h-8 text-xs"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  First Response (Minutes)
                </label>
                <Input
                  type="number"
                  min={5}
                  value={newFirstMins}
                  onChange={(e) => setNewFirstMins(Number(e.target.value))}
                  className="h-8 text-xs"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Next Response (Minutes)
                </label>
                <Input
                  type="number"
                  min={5}
                  value={newNextMins}
                  onChange={(e) => setNewNextMins(Number(e.target.value))}
                  className="h-8 text-xs"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Resolution Target (Minutes)
                </label>
                <Input
                  type="number"
                  min={15}
                  value={newResMins}
                  onChange={(e) => setNewResMins(Number(e.target.value))}
                  className="h-8 text-xs"
                  required
                />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={newPausePending}
                  onChange={(e) => setNewPausePending(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                <span>Pause SLA timers while conversation status is Pending</span>
              </label>
              <Button type="submit" size="sm" disabled={isSavingPolicy}>
                <Plus className="h-3.5 w-3.5 mr-1" />
                {isSavingPolicy ? "Saving..." : "Create SLA Policy"}
              </Button>
            </div>
          </form>
        )}

        {/* Escalation Thresholds Banner */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
              <Timer className="h-4 w-4 text-amber-600" />
              <span>75% Target Elapsed — At Risk</span>
            </div>
            <p className="mt-1 text-xs text-amber-800">
              Automatically transitions conversation to <strong>At Risk</strong> and notifies the assigned support agent.
            </p>
          </div>
          <div className="rounded-xl border border-orange-200 bg-orange-50/60 p-4">
            <div className="flex items-center gap-2 text-xs font-bold text-orange-900">
              <Clock className="h-4 w-4 text-orange-600" />
              <span>90% Target Elapsed — Team Lead Alert</span>
            </div>
            <p className="mt-1 text-xs text-orange-800">
              Escalates warning notification to the mailbox <strong>Team Lead</strong> for immediate intervention.
            </p>
          </div>
          <div className="rounded-xl border border-red-200 bg-red-50/60 p-4">
            <div className="flex items-center gap-2 text-xs font-bold text-red-900">
              <ShieldAlert className="h-4 w-4 text-red-600" />
              <span>100% Target Elapsed — SLA Breach</span>
            </div>
            <p className="mt-1 text-xs text-red-800">
              Records immutable <code>sla_events</code> breach timestamp and alerts Administrator if unresolved.
            </p>
          </div>
        </div>

        {/* Policies Table */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">SLA Policy</th>
                <th className="px-4 py-3">First Response</th>
                <th className="px-4 py-3">Next Response</th>
                <th className="px-4 py-3">Resolution Target</th>
                <th className="px-4 py-3">Business Calendar & Pause Rule</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {policies.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    <p className="font-semibold text-slate-700">No active SLA policies</p>
                    <p className="mt-1 text-xs text-slate-400">
                      Click &ldquo;+ New SLA Policy&rdquo; above to create and enforce business response targets.
                    </p>
                  </td>
                </tr>
              ) : (
                policies.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3.5 font-bold text-slate-900">
                      {p.name}
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge variant="outline">{p.firstResponseLabel}</Badge>
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge variant="outline">{p.nextResponseLabel}</Badge>
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge variant="secondary">{p.resolutionLabel}</Badge>
                    </td>
                    <td className="px-4 py-3.5 text-slate-600">
                      <div className="font-semibold text-slate-900">
                        {p.calendarName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {getTimezoneLabel(p.timezone)}
                      </div>
                      <div className="text-[11px] text-emerald-700">
                        {p.pauseRule}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeletePolicy(p.id)}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                        title="Delete SLA Policy"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

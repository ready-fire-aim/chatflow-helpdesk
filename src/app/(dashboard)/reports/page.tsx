"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  Globe,
  Inbox,
  Loader2,
  Mail,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  Smile,
  Star,
  Timer,
  TrendingDown,
  TrendingUp,
  UserCheck,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useWorkspace } from "@/components/providers/workspace-provider";
import { getCached, setCached } from "@/lib/client-cache";

type ReportTab =
  | "overview"
  | "volume"
  | "agents"
  | "mailboxes"
  | "sla"
  | "csat";

const DATE_PRESETS = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "last_7_days", label: "Last 7 Days" },
  { value: "last_30_days", label: "Last 30 Days" },
  { value: "this_month", label: "This Month" },
  { value: "last_month", label: "Last Month" },
  { value: "custom", label: "Custom Range" },
];

export default function ReportsDashboardPage() {
  const { currentUser, mailboxes: workspaceMailboxes } = useWorkspace();
  const isAdmin =
    currentUser?.role?.toLowerCase().includes("admin") ||
    currentUser?.roleSlug === "admin";
  const canViewReports =
    isAdmin || Boolean(currentUser?.permissions?.["reports.view"]);

  const [activeTab, setActiveTab] = React.useState<ReportTab>("overview");
  const [preset, setPreset] = React.useState("last_30_days");
  const [customStart, setCustomStart] = React.useState("");
  const [customEnd, setCustomEnd] = React.useState("");
  const [selectedMailbox, setSelectedMailbox] = React.useState("all");

  const [isLoading, setIsLoading] = React.useState(true);
  const [overviewData, setOverviewData] = React.useState<any>(null);
  const [volumeData, setVolumeData] = React.useState<any>(null);
  const [agentData, setAgentData] = React.useState<any>(null);
  const [mailboxData, setMailboxData] = React.useState<any>(null);
  const [slaData, setSlaData] = React.useState<any>(null);
  const [csatData, setCsatData] = React.useState<any>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const queryParams = React.useMemo(() => {
    const params = new URLSearchParams();
    params.set("preset", preset);
    if (preset === "custom" && customStart && customEnd) {
      params.set("startDate", customStart);
      params.set("endDate", customEnd);
    }
    if (selectedMailbox && selectedMailbox !== "all") {
      params.set("mailboxId", selectedMailbox);
    }
    return params.toString();
  }, [preset, customStart, customEnd, selectedMailbox]);

  const loadActiveTabData = React.useCallback((options?: { force?: boolean }) => {
    setErrorMsg(null);

    const endpointMap: Record<ReportTab, string> = {
      overview: `/api/reports/overview?${queryParams}`,
      volume: `/api/reports/volume?${queryParams}`,
      agents: `/api/reports/agents?${queryParams}`,
      mailboxes: `/api/reports/mailboxes?${queryParams}`,
      sla: `/api/reports/sla?${queryParams}`,
      csat: `/api/reports/csat?${queryParams}`,
    };

    const url = endpointMap[activeTab];
    const cacheKey = `report:${url}`;
    const cached = !options?.force ? getCached<any>(cacheKey, 30_000) : null;
    if (cached) {
      if (activeTab === "overview") setOverviewData(cached.data);
      if (activeTab === "volume") setVolumeData(cached.data);
      if (activeTab === "agents") setAgentData(cached.data);
      if (activeTab === "mailboxes") setMailboxData(cached.data);
      if (activeTab === "sla") setSlaData(cached.data);
      if (activeTab === "csat") setCsatData(cached.data);
      setIsLoading(false);
      if (cached.isFresh) return;
    } else {
      setIsLoading(true);
    }

    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to load report data.");
        return res.json();
      })
      .then((data) => {
        setCached(cacheKey, data);
        if (activeTab === "overview") setOverviewData(data);
        if (activeTab === "volume") setVolumeData(data);
        if (activeTab === "agents") setAgentData(data);
        if (activeTab === "mailboxes") setMailboxData(data);
        if (activeTab === "sla") setSlaData(data);
        if (activeTab === "csat") setCsatData(data);
      })
      .catch((err) => {
        if (!cached) {
          setErrorMsg(err instanceof Error ? err.message : "Error loading reports.");
        }
      })
      .finally(() => {
        if (!cached) {
          setIsLoading(false);
        }
      });
  }, [activeTab, queryParams]);

  React.useEffect(() => {
    if (!currentUser || !canViewReports) return;
    loadActiveTabData();
  }, [currentUser, canViewReports, loadActiveTabData]);

  const handleExportCsv = () => {
    const exportUrl = `/api/reports/export?type=${activeTab}&${queryParams}`;
    window.open(exportUrl, "_blank");
  };

  if (currentUser && !canViewReports) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-slate-50 p-6">
        <div className="max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h2 className="text-base font-bold text-slate-900">
            Access Restricted
          </h2>
          <p className="mt-1.5 text-xs text-slate-500">
            You do not have the <code>reports.view</code> permission required to view workspace analytics and reports. Contact your Organization Administrator if you need access.
          </p>
          <div className="mt-5">
            <Button asChild size="sm">
              <Link href="/inbox">Return to Shared Inbox</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto bg-slate-50 p-6">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        {/* Header Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Reporting &amp; Team Analytics
            </h1>
            <p className="text-xs text-slate-500">
              Live operational metrics, agent velocity, customer satisfaction, and SLA targets.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Mailbox Scope Dropdown */}
            <select
              value={selectedMailbox}
              onChange={(e) => setSelectedMailbox(e.target.value)}
              className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="all">All Mailboxes</option>
              {workspaceMailboxes.map((mb) => (
                <option key={mb.id} value={mb.id}>
                  {mb.name}
                </option>
              ))}
            </select>

            {/* Date Preset Dropdown */}
            <select
              value={preset}
              onChange={(e) => setPreset(e.target.value)}
              className="h-8 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              {DATE_PRESETS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>

            {/* Custom Range Inputs */}
            {preset === "custom" && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs"
                />
              </div>
            )}

            {/* Refresh */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => loadActiveTabData({ force: true })}
              disabled={isLoading}
              className="h-8 px-2.5"
              title="Refresh Analytics"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
            </Button>

            {/* CSV Export Button */}
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportCsv}
              className="h-8 text-xs font-semibold"
            >
              <Download className="mr-1.5 h-3.5 w-3.5 text-slate-600" />
              Export CSV
            </Button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-slate-200 gap-1 overflow-x-auto text-xs font-medium text-slate-600">
          {[
            { id: "overview", label: "Overview", icon: BarChart3 },
            { id: "volume", label: "Volume & Heatmap", icon: Clock },
            { id: "agents", label: "Agent Performance", icon: Users },
            { id: "mailboxes", label: "Mailbox Comparison", icon: Mail },
            { id: "sla", label: "SLA Compliance", icon: Timer },
            { id: "csat", label: "Customer Satisfaction", icon: Smile },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as ReportTab)}
                className={`flex items-center gap-2 border-b-2 px-3.5 py-2.5 transition-colors cursor-pointer ${
                  isActive
                    ? "border-blue-600 font-bold text-blue-600"
                    : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {/* =========================================================================
            TAB 1: OVERVIEW DASHBOARD
           ========================================================================= */}
        {activeTab === "overview" && overviewData && (
          <div className="space-y-6">
            {/* Top 4 KPI Grid */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {/* Card 1: Total Conversations */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold text-slate-700">Total Conversations</span>
                  <BarChart3 className="h-4 w-4 text-blue-600" />
                </div>
                <div className="mt-2 text-2xl font-bold text-slate-900">
                  {overviewData.kpis.totalCreated}
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                  <span>{overviewData.kpis.totalClosed} closed</span>
                  <span>{overviewData.kpis.repliesPerConv} replies/ticket</span>
                </div>
              </div>

              {/* Card 2: Average First Response Time */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold text-slate-700">Avg First Response</span>
                  <Clock className="h-4 w-4 text-emerald-600" />
                </div>
                <div className="mt-2 text-2xl font-bold text-slate-900">
                  {overviewData.kpis.avgFirstResponseLabel}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  From customer reply to first agent action
                </div>
              </div>

              {/* Card 3: SLA Compliance Rate (STRICTLY CONDITIONAL) */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold text-slate-700">SLA Compliance Rate</span>
                  <Timer className={`h-4 w-4 ${overviewData.kpis.hasActiveSlaPolicies ? "text-emerald-600" : "text-slate-400"}`} />
                </div>
                <div className="mt-2 text-2xl font-bold text-slate-900">
                  {overviewData.kpis.hasActiveSlaPolicies && overviewData.kpis.slaComplianceRate !== null
                    ? `${overviewData.kpis.slaComplianceRate}%`
                    : "—"}
                </div>
                <div className="mt-1 text-[11px]">
                  {overviewData.kpis.hasActiveSlaPolicies ? (
                    <span className="text-slate-500">
                      {overviewData.kpis.slaCompliant} met of {overviewData.kpis.slaEligible} tracked
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-slate-400">
                      <span>No active SLA policy</span>
                      <Link href="/sla" className="font-semibold text-blue-600 hover:underline">
                        · Configure SLA
                      </Link>
                    </span>
                  )}
                </div>
              </div>

              {/* Card 4: Customer Satisfaction (CSAT) */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold text-slate-700">Customer Satisfaction</span>
                  <Smile className="h-4 w-4 text-amber-500" />
                </div>
                <div className="mt-2 text-2xl font-bold text-slate-900">
                  {overviewData.kpis.csatScore !== null
                    ? `${overviewData.kpis.csatScore}%`
                    : "—"}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {overviewData.kpis.csatResponsesCount > 0
                    ? `${overviewData.kpis.csatResponsesCount} responses (${overviewData.kpis.csatAverage}/5.0 avg)`
                    : "Awaiting survey responses"}
                </div>
              </div>
            </div>

            {/* Velocity & Resolution Secondary Bar */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-semibold text-slate-500">Agent Replies Sent</div>
                <div className="mt-1 text-xl font-bold text-slate-900">{overviewData.kpis.agentReplies}</div>
                <p className="mt-0.5 text-[11px] text-slate-400">Total outgoing messages in period</p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-semibold text-slate-500">Avg Resolution Time</div>
                <div className="mt-1 text-xl font-bold text-slate-900">{overviewData.kpis.avgResolutionLabel}</div>
                <p className="mt-0.5 text-[11px] text-slate-400">From creation until closed status</p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-semibold text-slate-500">First Contact Resolution (FCR)</div>
                <div className="mt-1 text-xl font-bold text-slate-900">
                  {overviewData.kpis.firstContactResolutionRate !== null ? `${overviewData.kpis.firstContactResolutionRate}%` : "—"}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400">Tickets resolved in a single reply</p>
              </div>
            </div>

            {/* Daily Trend Chart (CSS / HTML Bar visualization) */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Daily Conversation Volume</h3>
                  <p className="text-xs text-slate-500">Created vs. Closed conversations over the selected range</p>
                </div>
                <div className="flex items-center gap-4 text-xs font-medium">
                  <div className="flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded-xs bg-blue-600" />
                    <span className="text-slate-600">New Created</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded-xs bg-emerald-500" />
                    <span className="text-slate-600">Closed</span>
                  </div>
                </div>
              </div>

              {overviewData.dailySeries && overviewData.dailySeries.length > 0 ? (
                <div className="space-y-2 pt-2">
                  <div className="flex h-44 items-end gap-1.5 overflow-x-auto border-b border-slate-200 pb-2">
                    {overviewData.dailySeries.map((d: any) => {
                      const maxVal = Math.max(
                        ...overviewData.dailySeries.map((x: any) => Math.max(x.newConversations, x.closedConversations)),
                        1
                      );
                      const heightCreated = Math.round((d.newConversations / maxVal) * 100);
                      const heightClosed = Math.round((d.closedConversations / maxVal) * 100);

                      return (
                        <div key={d.date} className="flex min-w-[28px] flex-1 flex-col items-center gap-1 h-full justify-end group">
                          <div className="flex items-end gap-0.5 w-full justify-center h-full">
                            <div
                              style={{ height: `${Math.max(heightCreated, 4)}%` }}
                              className="w-2.5 rounded-t-xs bg-blue-600 transition-all group-hover:bg-blue-700"
                              title={`${d.date}: ${d.newConversations} created`}
                            />
                            <div
                              style={{ height: `${Math.max(heightClosed, 4)}%` }}
                              className="w-2.5 rounded-t-xs bg-emerald-500 transition-all group-hover:bg-emerald-600"
                              title={`${d.date}: ${d.closedConversations} closed`}
                            />
                          </div>
                          <span className="text-[10px] text-slate-400 truncate max-w-[32px]">
                            {d.date.slice(5)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-slate-400">
                  No conversation activity recorded in this date range.
                </div>
              )}
            </div>
          </div>
        )}

        {/* =========================================================================
            TAB 2: VOLUME & HEATMAP
           ========================================================================= */}
        {activeTab === "volume" && volumeData && (
          <div className="space-y-6">
            {/* Heatmap Card */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="mb-4">
                <h3 className="text-sm font-bold text-slate-900">Busiest Hours Heatmap</h3>
                <p className="text-xs text-slate-500">
                  Inflow volume by day of the week and hour of the day (darker indicates peak support hours).
                </p>
              </div>

              <div className="overflow-x-auto">
                <div className="min-w-[650px] space-y-1">
                  {/* Hours Header */}
                  <div className="flex items-center text-[10px] font-semibold text-slate-400 pl-10 pb-1">
                    {Array.from({ length: 24 }, (_, i) => (
                      <div key={i} className="flex-1 text-center font-mono">
                        {i === 0 ? "12A" : i < 12 ? `${i}A` : i === 12 ? "12P" : `${i - 12}P`}
                      </div>
                    ))}
                  </div>

                  {/* 7 Days Rows */}
                  {volumeData.heatmap.matrix.map((row: number[], dayIdx: number) => {
                    const dayLabel = volumeData.heatmap.days[dayIdx];
                    const max = Math.max(volumeData.heatmap.maxHourlyVolume, 1);

                    return (
                      <div key={dayLabel} className="flex items-center gap-1">
                        <span className="w-9 text-xs font-bold text-slate-600">
                          {dayLabel}
                        </span>
                        <div className="flex flex-1 gap-1">
                          {row.map((val: number, hrIdx: number) => {
                            const intensity = val / max;
                            const bg =
                              val === 0
                                ? "bg-slate-100/70"
                                : intensity < 0.25
                                ? "bg-blue-200 text-blue-900"
                                : intensity < 0.6
                                ? "bg-blue-400 text-white"
                                : "bg-blue-600 text-white font-bold";

                            return (
                              <div
                                key={hrIdx}
                                className={`flex-1 h-6 rounded-xs flex items-center justify-center text-[10px] transition-transform hover:scale-110 cursor-pointer ${bg}`}
                                title={`${dayLabel} ${hrIdx}:00 — ${val} conversations`}
                              >
                                {val > 0 ? val : ""}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Status & Priority Breakdowns */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-bold text-slate-900 mb-3">Status Distribution</h3>
                <div className="space-y-2">
                  {volumeData.statusDistribution.map((s: any) => (
                    <div key={s.status} className="flex items-center justify-between text-xs">
                      <span className="capitalize font-semibold text-slate-700">{s.status}</span>
                      <Badge variant="outline">{s.count}</Badge>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-bold text-slate-900 mb-3">Priority Distribution</h3>
                <div className="space-y-2">
                  {volumeData.priorityDistribution.map((p: any) => (
                    <div key={p.priority} className="flex items-center justify-between text-xs">
                      <span className="capitalize font-semibold text-slate-700">{p.priority}</span>
                      <Badge variant="secondary">{p.count}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* =========================================================================
            TAB 3: AGENT PERFORMANCE SCORECARD
           ========================================================================= */}
        {activeTab === "agents" && agentData && (
          <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3">
              <h3 className="text-sm font-bold text-slate-900">Support Agent Scorecards</h3>
              <p className="text-xs text-slate-500">
                Individual agent workload, response velocity, customer satisfaction, and SLA targets.
              </p>
            </div>

            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Agent</th>
                  <th className="px-4 py-3 text-right">Assigned</th>
                  <th className="px-4 py-3 text-right">Closed</th>
                  <th className="px-4 py-3 text-right">Replies Sent</th>
                  <th className="px-4 py-3">Avg First Response</th>
                  <th className="px-4 py-3">Avg Resolution</th>
                  <th className="px-4 py-3 text-right">CSAT Rating</th>
                  <th className="px-4 py-3 text-right">SLA Met %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {agentData.agents.map((item: any) => (
                  <tr key={item.agent.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900">{item.agent.name}</div>
                      <div className="text-[11px] text-slate-400">{item.agent.email}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-700">
                      {item.assignedCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700">
                      {item.closedCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-blue-600">
                      {item.repliesSent}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {item.avgFirstResponseLabel}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {item.avgResolutionLabel}
                    </td>
                    <td className="px-4 py-3 text-right font-medium">
                      {item.csatAverage !== null ? (
                        <span className="text-amber-700 font-bold">
                          ★ {item.csatAverage} <span className="text-[11px] font-normal text-slate-400">({item.csatResponsesCount})</span>
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    {/* SLA Met %: Strictly conditional */}
                    <td className="px-4 py-3 text-right font-bold">
                      {agentData.hasActiveSlaPolicies && item.slaMetRate !== null ? (
                        <span className={item.slaMetRate >= 90 ? "text-emerald-600" : "text-amber-600"}>
                          {item.slaMetRate}%
                        </span>
                      ) : (
                        <span className="text-slate-400 font-normal" title={agentData.hasActiveSlaPolicies ? "No SLA tickets" : "No active SLA policy"}>
                          —
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* =========================================================================
            TAB 4: MAILBOX COMPARISON
           ========================================================================= */}
        {activeTab === "mailboxes" && mailboxData && (
          <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3">
              <h3 className="text-sm font-bold text-slate-900">Mailbox Volume &amp; Velocity Comparison</h3>
              <p className="text-xs text-slate-500">
                Comparative performance across all connected support mailboxes.
              </p>
            </div>

            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Mailbox</th>
                  <th className="px-4 py-3 text-right">Total Volume</th>
                  <th className="px-4 py-3 text-right">Open Backlog</th>
                  <th className="px-4 py-3 text-right">Closed</th>
                  <th className="px-4 py-3">Avg First Response</th>
                  <th className="px-4 py-3">Avg Resolution</th>
                  <th className="px-4 py-3 text-right">CSAT Score</th>
                  <th className="px-4 py-3 text-right">SLA Compliance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {mailboxData.mailboxes.map((item: any) => (
                  <tr key={item.mailbox.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${item.mailbox.status === "connected" ? "bg-emerald-500" : "bg-amber-500"}`} />
                        <span className="font-bold text-slate-900">{item.mailbox.name}</span>
                      </div>
                      <div className="pl-4 text-[11px] text-slate-400">{item.mailbox.email}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-slate-800">
                      {item.totalConversations}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-amber-700 font-semibold">
                      {item.openBacklog}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-emerald-700 font-semibold">
                      {item.closedCount}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{item.avgFirstResponseLabel}</td>
                    <td className="px-4 py-3 text-slate-600">{item.avgResolutionLabel}</td>
                    <td className="px-4 py-3 text-right font-semibold">
                      {item.csatScore !== null ? `${item.csatScore}%` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right font-bold">
                      {mailboxData.hasActiveSlaPolicies && item.slaComplianceRate !== null ? (
                        <span className={item.slaComplianceRate >= 90 ? "text-emerald-600" : "text-amber-600"}>
                          {item.slaComplianceRate}%
                        </span>
                      ) : (
                        <span className="text-slate-400 font-normal">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* =========================================================================
            TAB 5: SLA COMPLIANCE (STRICTLY CONDITIONAL ON ACTIVE SLA POLICIES)
           ========================================================================= */}
        {activeTab === "sla" && (
          <div className="space-y-6">
            {!slaData?.hasActiveSlaPolicies ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center shadow-xs space-y-3">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                  <Timer className="h-6 w-6" />
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  No Active SLA Policies Configured
                </h3>
                <p className="mx-auto max-w-md text-xs text-slate-500">
                  SLA compliance reports and breach targets only activate once an SLA policy is configured. Organization Admins can add and manage policies in SLA Studio.
                </p>
                <div className="pt-2">
                  <Link href="/sla">
                    <Button size="sm">
                      <Timer className="mr-1.5 h-3.5 w-3.5" />
                      Configure SLA Policies
                    </Button>
                  </Link>
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                {/* 4 SLA Cards */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
                    <div className="text-xs font-semibold text-emerald-800">Compliance Rate</div>
                    <div className="mt-1 text-2xl font-bold text-emerald-900">
                      {slaData.complianceRate !== null ? `${slaData.complianceRate}%` : "—"}
                    </div>
                    <p className="text-[11px] text-emerald-700 mt-0.5">Tickets meeting all response/resolution deadlines</p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="text-xs font-semibold text-slate-600">Tracked Tickets</div>
                    <div className="mt-1 text-2xl font-bold text-slate-900">{slaData.totalTracked}</div>
                    <p className="text-[11px] text-slate-400 mt-0.5">Subject to active SLA timers</p>
                  </div>

                  <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
                    <div className="text-xs font-semibold text-amber-800">At Risk</div>
                    <div className="mt-1 text-2xl font-bold text-amber-900">{slaData.atRiskCount}</div>
                    <p className="text-[11px] text-amber-700 mt-0.5">&gt;75% target elapsed</p>
                  </div>

                  <div className="rounded-xl border border-red-200 bg-red-50/60 p-4">
                    <div className="text-xs font-semibold text-red-800">Breached</div>
                    <div className="mt-1 text-2xl font-bold text-red-900">{slaData.breachedCount}</div>
                    <p className="text-[11px] text-red-700 mt-0.5">Exceeded target deadline</p>
                  </div>
                </div>

                {/* Breakdown by Priority */}
                <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
                  <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3">
                    <h3 className="text-sm font-bold text-slate-900">SLA Compliance by Priority</h3>
                    <p className="text-xs text-slate-500">Breakdown of met and breached tickets by urgency tier</p>
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Priority</th>
                        <th className="px-4 py-3 text-right">Total Tracked</th>
                        <th className="px-4 py-3 text-right">Met</th>
                        <th className="px-4 py-3 text-right">Breached</th>
                        <th className="px-4 py-3 text-right">Compliance %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {slaData.byPriority.map((row: any) => (
                        <tr key={row.priority} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-bold uppercase text-slate-800">{row.priority}</td>
                          <td className="px-4 py-3 text-right font-mono">{row.total}</td>
                          <td className="px-4 py-3 text-right font-mono text-emerald-700 font-semibold">{row.met}</td>
                          <td className="px-4 py-3 text-right font-mono text-red-600 font-semibold">{row.breached}</td>
                          <td className="px-4 py-3 text-right font-bold text-blue-600">{row.rate}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* =========================================================================
            TAB 6: CUSTOMER SATISFACTION (CSAT)
           ========================================================================= */}
        {activeTab === "csat" && csatData && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="text-xs font-semibold text-slate-500">CSAT Score</div>
                <div className="mt-2 text-3xl font-extrabold text-slate-900">
                  {csatData.score !== null ? `${csatData.score}%` : "—"}
                </div>
                <p className="mt-1 text-xs text-slate-400">Positive ratings (4-5 stars) out of total</p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="text-xs font-semibold text-slate-500">Average Rating</div>
                <div className="mt-2 text-3xl font-extrabold text-amber-600">
                  {csatData.averageRating !== null ? `★ ${csatData.averageRating}` : "—"}
                </div>
                <p className="mt-1 text-xs text-slate-400">Based on 1.0 to 5.0 rating scale</p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="text-xs font-semibold text-slate-500">Responses Received</div>
                <div className="mt-2 text-3xl font-extrabold text-slate-900">
                  {csatData.totalResponses}
                </div>
                <p className="mt-1 text-xs text-slate-400">Customer feedback submissions</p>
              </div>
            </div>

            {/* Star Distribution Progress Bars */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
              <h3 className="text-sm font-bold text-slate-900 mb-3">Rating Breakdown</h3>
              <div className="space-y-2">
                {csatData.breakdown.map((b: any) => (
                  <div key={b.rating} className="flex items-center gap-3 text-xs">
                    <span className="w-16 font-semibold text-slate-700">
                      {b.rating} Stars ({b.label})
                    </span>
                    <div className="flex-1 h-3 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        style={{ width: `${b.pct}%` }}
                        className={`h-full ${
                          b.rating >= 4 ? "bg-emerald-500" : b.rating === 3 ? "bg-amber-400" : "bg-red-500"
                        }`}
                      />
                    </div>
                    <span className="w-14 text-right text-slate-500 font-mono">
                      {b.count} ({b.pct}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Recent Feedback Reviews Stream */}
            <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
              <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3">
                <h3 className="text-sm font-bold text-slate-900">Customer Reviews &amp; Comments</h3>
                <p className="text-xs text-slate-500">Direct feedback received on closed support conversations</p>
              </div>

              {csatData.feedback && csatData.feedback.length > 0 ? (
                <div className="divide-y divide-slate-100">
                  {csatData.feedback.map((f: any) => (
                    <div key={f.id} className="p-4 hover:bg-slate-50 transition-colors">
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-amber-600">
                            {"★".repeat(f.rating)}
                            {"☆".repeat(5 - f.rating)}
                          </span>
                          <span className="font-semibold text-slate-800">
                            {f.customerEmail || "Customer"}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-400">
                          {new Date(f.createdAt).toLocaleDateString()}
                        </span>
                      </div>

                      {f.comment && (
                        <p className="mt-2 text-xs text-slate-700 bg-slate-50 p-2.5 rounded-lg border border-slate-100 italic">
                          &ldquo;{f.comment}&rdquo;
                        </p>
                      )}

                      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                        <Link
                          href={`/inbox?folder=closed&conversationId=${f.conversationId}`}
                          className="text-blue-600 hover:underline"
                        >
                          Ticket #{f.conversationNumber} · {f.conversationSubject}
                        </Link>
                        <span>Agent: {f.agentName || "Unassigned"}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-8 text-center text-xs text-slate-400">
                  No written feedback comments received in this period.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Layers,
  Loader2,
  MoreVertical,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Workflow,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { WorkflowEditorDrawer } from "@/components/workflows/workflow-editor-drawer";
import { WorkflowHistoryModal } from "@/components/workflows/workflow-history-modal";
import { RuleSimulatorModal } from "@/components/workflows/rule-simulator-modal";
import { useWorkspace } from "@/components/providers/workspace-provider";
import { getCached, invalidateCached, setCached } from "@/lib/client-cache";
import { formatDistanceToNow } from "date-fns";

interface WorkflowListItem {
  id: string;
  name: string;
  description: string | null;
  version: number;
  isActive: boolean;
  triggerType: string;
  executionOrder: number;
  runOncePerConversation: boolean;
  delaySeconds: number;
  totalExecutionsCount: number;
  failedExecutionsCount: number;
  lastExecutedAt: string | null;
  createdAt: string;
  createdByName: string | null;
  conditionsCount: number;
  actionsCount: number;
}

export default function WorkflowsPage() {
  const { mailboxes } = useWorkspace();

  const [workflowsList, setWorkflowsList] = React.useState<WorkflowListItem[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Modal / Drawer states
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editingWorkflowId, setEditingWorkflowId] = React.useState<string | null>(null);

  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [historyWf, setHistoryWf] = React.useState<{ id: string; name: string } | null>(null);

  const [simulatorOpen, setSimulatorOpen] = React.useState(false);
  const [simulatorWfId, setSimulatorWfId] = React.useState<string | null>(null);

  // Available metadata for dropdowns
  const [availableAgents, setAvailableAgents] = React.useState<
    Array<{ id: string; name: string }>
  >([]);
  const [availableTeams, setAvailableTeams] = React.useState<
    Array<{ id: string; name: string }>
  >([]);

  const loadWorkflows = React.useCallback(async (options?: { force?: boolean }) => {
    const cacheKey = "workflows_list";
    if (options?.force) {
      invalidateCached(cacheKey);
    }
    const cached = !options?.force
      ? getCached<WorkflowListItem[]>(cacheKey, 15_000)
      : null;

    if (cached) {
      setWorkflowsList(cached.data);
      setIsLoading(false);
      if (cached.isFresh) return;
    } else if (!options?.force) {
      setIsLoading(true);
    }

    setError(null);
    try {
      const res = await fetch("/api/workflows");
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Failed to load workflows");
      }
      const data = await res.json();
      const rows = Array.isArray(data.workflows) ? data.workflows : [];
      setCached(cacheKey, rows);
      setWorkflowsList(rows);
    } catch (err) {
      if (!cached) {
        setError(err instanceof Error ? err.message : "Error loading workflows");
      }
    } finally {
      if (!cached) {
        setIsLoading(false);
      }
    }
  }, []);

  React.useEffect(() => {
    loadWorkflows();

    // Fetch team members & teams for editor pickers
    fetch("/api/team/members")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.members)) {
          setAvailableAgents(
            data.members
              .map((m: { userId?: string; id?: string; name: string }) => ({
                id: m.userId || m.id || "",
                name: m.name,
              }))
              .filter((a: { id: string; name: string }) => Boolean(a.id))
          );
        }
      })
      .catch(() => {});
  }, [loadWorkflows]);

  const handleToggleActive = async (wf: WorkflowListItem) => {
    const nextState = !wf.isActive;
    setWorkflowsList((prev) =>
      prev.map((item) =>
        item.id === wf.id ? { ...item, isActive: nextState } : item
      )
    );

    try {
      await fetch(`/api/workflows/${wf.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: nextState }),
      });
      invalidateCached("workflows_list");
    } catch {
      loadWorkflows({ force: true });
    }
  };

  const handleReorder = async (index: number, direction: "up" | "down") => {
    const targetIdx = direction === "up" ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= workflowsList.length) return;

    const copy = [...workflowsList];
    const temp = copy[index];
    copy[index] = copy[targetIdx];
    copy[targetIdx] = temp;

    setWorkflowsList(copy);

    try {
      await fetch("/api/workflows/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: copy.map((w) => w.id) }),
      });
      invalidateCached("workflows_list");
    } catch {
      loadWorkflows({ force: true });
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!confirm(`Are you sure you want to delete workflow "${name}"?`)) return;

    try {
      const res = await fetch(`/api/workflows/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Failed to delete");
      }
      loadWorkflows({ force: true });
    } catch (err) {
      alert(err instanceof Error ? err.message : "Error deleting workflow");
    }
  };

  // Metrics summary
  const activeCount = workflowsList.filter((w) => w.isActive).length;
  const totalRuns = workflowsList.reduce((acc, w) => acc + (w.totalExecutionsCount || 0), 0);
  const totalFailed = workflowsList.reduce((acc, w) => acc + (w.failedExecutionsCount || 0), 0);
  const successRate = totalRuns > 0 ? Math.round(((totalRuns - totalFailed) / totalRuns) * 100) : 100;

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto bg-slate-50 p-6">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-white shadow-xs">
                <Workflow className="h-4 w-4" />
              </div>
              <h1 className="text-lg font-bold text-slate-900">
                Rule-Based Workflow Automation Engine
              </h1>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Event-driven rules with multi-condition AND/OR groups, 15 automated actions, loop protection, and 1-click retry.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSimulatorWfId(null);
                setSimulatorOpen(true);
              }}
              className="h-8 text-xs cursor-pointer border-slate-300"
            >
              <Play className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
              Test Rule Simulator
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setEditingWorkflowId(null);
                setEditorOpen(true);
              }}
              className="h-8 text-xs bg-blue-600 hover:bg-blue-700 text-white cursor-pointer shadow-xs"
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Create Workflow
            </Button>
          </div>
        </div>

        {/* Stats Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Active Workflows
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-xl font-bold text-slate-900">{activeCount}</span>
              <span className="text-xs text-slate-400">/ {workflowsList.length} configured</span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Total Executions
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-xl font-bold text-slate-900">{totalRuns.toLocaleString()}</span>
              <span className="text-xs text-slate-400">runs</span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Success Rate
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-xl font-bold text-emerald-600">{successRate}%</span>
              <span className="text-xs text-slate-400">{totalFailed} failed</span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Execution Safety
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-700 font-bold">
                Recursion Cap &le; 3
              </Badge>
            </div>
          </div>
        </div>

        {/* Main Workflows Table */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          {error && (
            <div className="flex items-center gap-2 border-b border-red-200 bg-red-50 p-4 text-xs text-red-700">
              <AlertCircle className="h-4 w-4" />
              <span>{error}</span>
            </div>
          )}

          {isLoading ? (
            <div className="flex h-64 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
            </div>
          ) : workflowsList.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                <Workflow className="h-6 w-6" />
              </div>
              <h3 className="text-sm font-bold text-slate-900">
                No automation workflows configured yet
              </h3>
              <p className="mx-auto max-w-sm text-xs text-slate-500">
                Create your first workflow rule to automatically route tickets, set priorities, and trigger actions.
              </p>
              <Button
                size="sm"
                onClick={() => {
                  setEditingWorkflowId(null);
                  setEditorOpen(true);
                }}
                className="bg-blue-600 hover:bg-blue-700 text-white text-xs cursor-pointer"
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Create First Workflow
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4 w-12 text-center">Order</th>
                    <th className="py-3 px-4">Workflow Rule</th>
                    <th className="py-3 px-4">Trigger Event</th>
                    <th className="py-3 px-4">Conditions</th>
                    <th className="py-3 px-4">Actions</th>
                    <th className="py-3 px-4">Runs / Failed</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {workflowsList.map((wf, idx) => (
                    <tr
                      key={wf.id}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      {/* Priority Order & Reordering buttons */}
                      <td className="py-3.5 px-4 text-center">
                        <div className="flex flex-col items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => handleReorder(idx, "up")}
                            disabled={idx === 0}
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 disabled:opacity-20 cursor-pointer"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <span className="text-[11px] font-bold text-slate-700">
                            {idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleReorder(idx, "down")}
                            disabled={idx === workflowsList.length - 1}
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 disabled:opacity-20 cursor-pointer"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                        </div>
                      </td>

                      {/* Rule Name & Description */}
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">
                          {wf.name}
                        </div>
                        {wf.description && (
                          <div className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                            {wf.description}
                          </div>
                        )}
                        <div className="flex items-center gap-2 text-[10px] text-slate-400 mt-1">
                          <span>v{wf.version}</span>
                          {wf.runOncePerConversation && (
                            <span className="text-amber-700 font-medium">
                              Run-once
                            </span>
                          )}
                          {wf.lastExecutedAt && (
                            <span>
                              Last run{" "}
                              {formatDistanceToNow(new Date(wf.lastExecutedAt), {
                                addSuffix: true,
                              })}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Trigger Badge */}
                      <td className="py-3.5 px-4">
                        <Badge
                          variant="outline"
                          className="font-mono text-[10px] bg-slate-50 border-slate-300 text-slate-700"
                        >
                          {wf.triggerType}
                        </Badge>
                      </td>

                      {/* Condition Count */}
                      <td className="py-3.5 px-4">
                        <span className="font-semibold text-slate-800">
                          {wf.conditionsCount}
                        </span>
                        <span className="text-slate-400 text-[11px]"> rule{wf.conditionsCount !== 1 ? "s" : ""}</span>
                      </td>

                      {/* Actions Count */}
                      <td className="py-3.5 px-4">
                        <span className="font-semibold text-slate-800">
                          {wf.actionsCount}
                        </span>
                        <span className="text-slate-400 text-[11px]"> step{wf.actionsCount !== 1 ? "s" : ""}</span>
                      </td>

                      {/* Executions Stats */}
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">
                          {wf.totalExecutionsCount.toLocaleString()}
                        </div>
                        {wf.failedExecutionsCount > 0 ? (
                          <span className="text-[11px] font-semibold text-red-600">
                            {wf.failedExecutionsCount} failed
                          </span>
                        ) : (
                          <span className="text-[11px] text-emerald-600">
                            100% OK
                          </span>
                        )}
                      </td>

                      {/* Active Toggle */}
                      <td className="py-3.5 px-4">
                        <button
                          type="button"
                          onClick={() => handleToggleActive(wf)}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold cursor-pointer transition-colors ${
                            wf.isActive
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-300"
                              : "bg-slate-100 text-slate-500 border border-slate-300"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              wf.isActive ? "bg-emerald-500" : "bg-slate-400"
                            }`}
                          />
                          {wf.isActive ? "Active" : "Paused"}
                        </button>
                      </td>

                      {/* Action buttons */}
                      <td className="py-3.5 px-4 text-right space-x-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setSimulatorWfId(wf.id);
                            setSimulatorOpen(true);
                          }}
                          className="h-7 px-2 text-xs text-slate-600 hover:text-emerald-700 cursor-pointer"
                          title="Simulate rule in dry-run mode"
                        >
                          <Play className="h-3 w-3" />
                        </Button>

                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setHistoryWf({ id: wf.id, name: wf.name });
                            setHistoryOpen(true);
                          }}
                          className="h-7 px-2 text-xs text-slate-600 hover:text-blue-700 cursor-pointer"
                          title="View Execution Run Logs"
                        >
                          <History className="h-3 w-3" />
                        </Button>

                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setEditingWorkflowId(wf.id);
                            setEditorOpen(true);
                          }}
                          className="h-7 px-2 text-xs text-slate-600 hover:text-blue-700 cursor-pointer"
                          title="Edit Workflow"
                        >
                          <Pencil className="h-3 w-3" />
                        </Button>

                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDelete(wf.id, wf.name)}
                          className="h-7 px-2 text-xs text-slate-400 hover:text-red-700 cursor-pointer"
                          title="Delete Workflow"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Workflow Editor Drawer */}
      <WorkflowEditorDrawer
        isOpen={editorOpen}
        workflowId={editingWorkflowId}
        onClose={() => setEditorOpen(false)}
        onSaved={() => loadWorkflows({ force: true })}
        availableMailboxes={mailboxes}
        availableTeams={availableTeams}
        availableAgents={availableAgents}
      />

      {/* History & Execution Logs Modal */}
      {historyWf && (
        <WorkflowHistoryModal
          isOpen={historyOpen}
          workflowId={historyWf.id}
          workflowName={historyWf.name}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {/* Rule Simulator Modal */}
      <RuleSimulatorModal
        isOpen={simulatorOpen}
        onClose={() => setSimulatorOpen(false)}
        availableWorkflows={workflowsList}
        defaultWorkflowId={simulatorWfId}
      />
    </div>
  );
}

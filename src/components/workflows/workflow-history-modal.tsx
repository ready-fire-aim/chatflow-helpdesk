"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatDistanceToNow } from "date-fns";

interface ExecutionLogItem {
  id: string;
  stepOrder: number;
  actionType: string;
  status: "success" | "failed";
  details?: Record<string, unknown> | null;
  createdAt: string;
}

interface WorkflowExecutionItem {
  id: string;
  workflowId: string;
  workflowVersion: number;
  conversationId: string;
  conversationNumber?: number | null;
  conversationSubject?: string | null;
  status: "queued" | "running" | "completed" | "failed" | "skipped";
  recursionDepth: number;
  retryCount: number;
  errorMessage?: string | null;
  executedAt: string;
  logs: ExecutionLogItem[];
}

interface WorkflowHistoryModalProps {
  isOpen: boolean;
  workflowId: string | null;
  workflowName: string;
  onClose: () => void;
}

export function WorkflowHistoryModal({
  isOpen,
  workflowId,
  workflowName,
  onClose,
}: WorkflowHistoryModalProps) {
  const [executions, setExecutions] = React.useState<WorkflowExecutionItem[]>([]);
  const [isLoading, setIsLoading] = React.useState(false);
  const [retryingId, setRetryingId] = React.useState<string | null>(null);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const loadExecutions = React.useCallback(() => {
    if (!workflowId || !isOpen) return;
    setIsLoading(true);
    setError(null);
    fetch(`/api/workflows/${workflowId}/executions?limit=30`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.executions)) {
          setExecutions(data.executions);
          if (data.executions.length > 0 && !expandedId) {
            setExpandedId(data.executions[0].id);
          }
        }
      })
      .catch((err) => setError(err.message || "Failed to load run history"))
      .finally(() => setIsLoading(false));
  }, [workflowId, isOpen, expandedId]);

  React.useEffect(() => {
    loadExecutions();
  }, [loadExecutions]);

  if (!isOpen) return null;

  const handleRetry = async (execId: string) => {
    if (!workflowId) return;
    setRetryingId(execId);
    try {
      const res = await fetch(
        `/api/workflows/${workflowId}/executions/${execId}/retry`,
        { method: "POST" }
      );
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Retry failed");
      }
      loadExecutions();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to retry execution");
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
              <History className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Run History: {workflowName}
              </h2>
              <p className="text-xs text-slate-500">
                Audit logs, action results, and 1-click retry.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={loadExecutions}
              disabled={isLoading}
              className="h-8 text-xs cursor-pointer"
            >
              <RefreshCw
                className={`mr-1.5 h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <AlertCircle className="h-4 w-4" />
              <span>{error}</span>
            </div>
          )}

          {isLoading && executions.length === 0 ? (
            <div className="flex h-48 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
            </div>
          ) : executions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-500">
              <p className="text-xs font-semibold text-slate-700">
                No recorded executions for this workflow yet.
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                Runs will appear here automatically when matching events trigger this rule.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {executions.map((exec) => {
                const isExpanded = expandedId === exec.id;
                const isRetrying = retryingId === exec.id;

                return (
                  <div
                    key={exec.id}
                    className="overflow-hidden rounded-xl border border-slate-200 bg-white transition-all shadow-2xs"
                  >
                    {/* Header Row */}
                    <div
                      onClick={() =>
                        setExpandedId(isExpanded ? null : exec.id)
                      }
                      className="flex flex-wrap items-center justify-between gap-3 p-3.5 hover:bg-slate-50 cursor-pointer"
                    >
                      <div className="flex items-center gap-3">
                        <button type="button" className="text-slate-400">
                          {isExpanded ? (
                            <ChevronDown className="h-4 w-4" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </button>

                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-900">
                              Ticket #{exec.conversationNumber || "—"}
                            </span>
                            <span className="text-xs text-slate-500 truncate max-w-xs">
                              {exec.conversationSubject || "(No subject)"}
                            </span>
                            <Badge
                              variant="outline"
                              className={
                                exec.status === "completed"
                                  ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                                  : exec.status === "failed"
                                  ? "border-red-300 bg-red-50 text-red-700"
                                  : "border-slate-300 bg-slate-50 text-slate-600"
                              }
                            >
                              {exec.status.toUpperCase()}
                            </Badge>
                          </div>
                          <div className="flex items-center gap-3 text-[11px] text-slate-400 mt-1">
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {formatDistanceToNow(new Date(exec.executedAt), {
                                addSuffix: true,
                              })}
                            </span>
                            <span>Version v{exec.workflowVersion}</span>
                            {exec.retryCount > 0 && (
                              <span className="text-amber-600 font-medium">
                                Retried ({exec.retryCount}x)
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {exec.status === "failed" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRetry(exec.id);
                            }}
                            disabled={isRetrying}
                            className="h-7 text-xs border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 cursor-pointer"
                          >
                            <RotateCcw
                              className={`mr-1 h-3 w-3 ${isRetrying ? "animate-spin" : ""}`}
                            />
                            {isRetrying ? "Retrying..." : "Retry"}
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Expandable Step-by-Step Logs */}
                    {isExpanded && (
                      <div className="border-t border-slate-100 bg-slate-50/50 p-4 space-y-2">
                        {exec.errorMessage && (
                          <div className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700 font-medium mb-3">
                            Error: {exec.errorMessage}
                          </div>
                        )}

                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Executed Action Steps ({exec.logs?.length || 0})
                        </span>

                        {exec.logs && exec.logs.length > 0 ? (
                          <div className="space-y-1.5 pt-1">
                            {exec.logs.map((log) => (
                              <div
                                key={log.id}
                                className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                              >
                                <div className="flex items-center gap-2">
                                  {log.status === "success" ? (
                                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                                  ) : (
                                    <XCircle className="h-3.5 w-3.5 text-red-600" />
                                  )}
                                  <span className="font-semibold text-slate-800">
                                    Step {log.stepOrder + 1}:
                                  </span>
                                  <span className="font-mono text-slate-600">
                                    {log.actionType}
                                  </span>
                                </div>
                                {log.details && (
                                  <span className="text-[11px] text-slate-500 font-mono">
                                    {JSON.stringify(log.details)}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-slate-400 italic">
                            No action steps recorded for this run.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-slate-200 bg-slate-50 px-6 py-3">
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}


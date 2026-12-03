"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileQuestion,
  Loader2,
  Play,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";

interface RuleSimulatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  availableWorkflows: Array<{ id: string; name: string }>;
  defaultWorkflowId?: string | null;
}

interface EvaluatedConditionResult {
  field: string;
  operator: string;
  targetValue: unknown;
  actualValue: unknown;
  passed: boolean;
}

interface SimulatedActionResult {
  stepOrder: number;
  actionType: string;
  payload: Record<string, unknown>;
  simulatedOutcome: string;
}

export function RuleSimulatorModal({
  isOpen,
  onClose,
  availableWorkflows,
  defaultWorkflowId,
}: RuleSimulatorModalProps) {
  const [selectedWfId, setSelectedWfId] = React.useState<string>(
    defaultWorkflowId || availableWorkflows[0]?.id || ""
  );
  const [simMode, setSimMode] = React.useState<"mock" | "real">("mock");

  // Mock inputs
  const [mockSubject, setMockSubject] = React.useState("Urgent: Billing issue on invoice #1042");
  const [mockBody, setMockBody] = React.useState("Hello, we were charged twice for our subscription.");
  const [mockEmail, setMockEmail] = React.useState("customer@acme-corp.com");
  const [mockPriority, setMockPriority] = React.useState("normal");
  const [mockStatus, setMockStatus] = React.useState("open");

  // Real conversation input
  const [realConversationId, setRealConversationId] = React.useState("");

  const [isLoading, setIsLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [result, setResult] = React.useState<{
    matched: boolean;
    evaluatedConditions: EvaluatedConditionResult[];
    simulatedActions: SimulatedActionResult[];
    contextSummary?: Record<string, unknown>;
  } | null>(null);

  React.useEffect(() => {
    if (defaultWorkflowId) setSelectedWfId(defaultWorkflowId);
  }, [defaultWorkflowId]);

  if (!isOpen) return null;

  const handleRunSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWfId) {
      setError("Please select a workflow to test.");
      return;
    }

    setIsLoading(true);
    setError(null);
    setResult(null);

    const payload: Record<string, unknown> = {
      workflowId: selectedWfId,
    };

    if (simMode === "real" && realConversationId.trim()) {
      payload.conversationId = realConversationId.trim();
    } else {
      payload.mockData = {
        subject: mockSubject,
        bodyText: mockBody,
        customerEmail: mockEmail,
        priority: mockPriority,
        status: mockStatus,
      };
    }

    try {
      const res = await fetch("/api/workflows/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Simulation failed");
      }

      const data = await res.json();
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error executing simulator");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Rule Simulator (Dry Run Mode)
              </h2>
              <p className="text-xs text-slate-500">
                Simulate rule matching and action execution without altering database records.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Form Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <AlertCircle className="h-4 w-4" />
              <span>{error}</span>
            </div>
          )}

          <form id="simulator-form" onSubmit={handleRunSimulation} className="space-y-4">
            {/* Workflow selector */}
            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Target Workflow to Test
              </label>
              <select
                value={selectedWfId}
                onChange={(e) => setSelectedWfId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              >
                <option value="">Select a Workflow...</option>
                {availableWorkflows.map((wf) => (
                  <option key={wf.id} value={wf.id}>
                    {wf.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Input mode tabs */}
            <div className="flex border-b border-slate-200 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setSimMode("mock")}
                className={`pb-2 px-3 border-b-2 cursor-pointer ${
                  simMode === "mock"
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-slate-500 hover:text-slate-700"
                }`}
              >
                Simulated Test Inputs
              </button>
              <button
                type="button"
                onClick={() => setSimMode("real")}
                className={`pb-2 px-3 border-b-2 cursor-pointer ${
                  simMode === "real"
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-slate-500 hover:text-slate-700"
                }`}
              >
                From Existing Conversation ID
              </button>
            </div>

            {simMode === "mock" ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700">
                      Subject Line
                    </label>
                    <Input
                      value={mockSubject}
                      onChange={(e) => setMockSubject(e.target.value)}
                      className="mt-1 h-8 text-xs bg-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700">
                      Customer Email
                    </label>
                    <Input
                      value={mockEmail}
                      onChange={(e) => setMockEmail(e.target.value)}
                      className="mt-1 h-8 text-xs bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-700">
                    Message Body Text
                  </label>
                  <textarea
                    value={mockBody}
                    onChange={(e) => setMockBody(e.target.value)}
                    rows={2}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white p-2 text-xs text-slate-800"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700">
                      Priority
                    </label>
                    <select
                      value={mockPriority}
                      onChange={(e) => setMockPriority(e.target.value)}
                      className="mt-1 w-full h-8 rounded border border-slate-300 bg-white px-2 text-xs"
                    >
                      <option value="low">Low</option>
                      <option value="normal">Normal</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700">
                      Status
                    </label>
                    <select
                      value={mockStatus}
                      onChange={(e) => setMockStatus(e.target.value)}
                      className="mt-1 w-full h-8 rounded border border-slate-300 bg-white px-2 text-xs"
                    >
                      <option value="open">Open</option>
                      <option value="pending">Pending</option>
                      <option value="closed">Closed</option>
                    </select>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                <label className="text-xs font-semibold text-slate-700">
                  Conversation UUID
                </label>
                <Input
                  value={realConversationId}
                  onChange={(e) => setRealConversationId(e.target.value)}
                  placeholder="Paste conversation UUID (e.g. 6c54d43a-d441-4d5a-96ad-319226ea1c27)"
                  className="h-8 text-xs bg-white font-mono"
                  required
                />
              </div>
            )}
          </form>

          {/* Simulation Results Card */}
          {result && (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm animate-in fade-in duration-150">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Simulation Result:
                  </span>
                  {result.matched ? (
                    <Badge className="bg-emerald-600 text-white font-bold">
                      MATCHED (Would Execute)
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="border-red-300 bg-red-50 text-red-700 font-bold">
                      DID NOT MATCH
                    </Badge>
                  )}
                </div>
              </div>

              {/* Conditions Checklist */}
              <div className="space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Condition Evaluations ({result.evaluatedConditions?.length || 0})
                </span>
                <div className="space-y-1.5">
                  {result.evaluatedConditions?.map((c, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        {c.passed ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                        ) : (
                          <XCircle className="h-4 w-4 text-red-600 shrink-0" />
                        )}
                        <span className="font-semibold text-slate-800 font-mono">
                          {c.field} {c.operator} &quot;{String(c.targetValue)}&quot;
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500 font-mono">
                        Actual: &quot;{String(c.actualValue ?? "")}&quot;
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Simulated Actions */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Simulated Actions ({result.simulatedActions?.length || 0})
                </span>
                <div className="space-y-1.5">
                  {result.simulatedActions?.map((act, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-slate-200 text-[10px] font-bold text-slate-700">
                          {idx + 1}
                        </span>
                        <span className="font-semibold text-slate-800">
                          {act.actionType}
                        </span>
                      </div>
                      <Badge
                        variant="outline"
                        className={
                          result.matched
                            ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                            : "border-slate-300 text-slate-400"
                        }
                      >
                        {act.simulatedOutcome}
                      </Badge>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-3">
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            type="submit"
            form="simulator-form"
            size="sm"
            disabled={isLoading || !selectedWfId}
            className="bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
          >
            {isLoading ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                Simulating...
              </>
            ) : (
              <>
                <Play className="mr-1.5 h-3.5 w-3.5" />
                Run Dry-Run Test
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}


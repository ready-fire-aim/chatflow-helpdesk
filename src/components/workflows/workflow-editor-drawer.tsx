"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Layers,
  Loader2,
  Play,
  Plus,
  Trash2,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface WorkflowConditionInput {
  id?: string;
  groupIndex: number;
  parentGroupIndex?: number | null;
  logicalOperator: "AND" | "OR";
  field: string;
  operator: string;
  value: unknown;
}

export interface WorkflowActionInput {
  id?: string;
  stepOrder: number;
  actionType: string;
  actionPayload: Record<string, unknown>;
}

export interface WorkflowDetail {
  id?: string;
  name: string;
  description?: string | null;
  triggerType: string;
  isActive: boolean;
  runOncePerConversation: boolean;
  delaySeconds: number;
  executionOrder?: number;
  conditions: WorkflowConditionInput[];
  actions: WorkflowActionInput[];
}

interface WorkflowEditorDrawerProps {
  isOpen: boolean;
  workflowId?: string | null;
  onClose: () => void;
  onSaved: () => void;
  availableMailboxes?: Array<{ id: string; name: string }>;
  availableTeams?: Array<{ id: string; name: string }>;
  availableAgents?: Array<{ id: string; name: string }>;
}

const TRIGGER_OPTIONS = [
  { value: "conversation.created", label: "When conversation is created (New ticket)" },
  { value: "customer.replied", label: "When customer replies" },
  { value: "agent.replied", label: "When agent replies" },
  { value: "status.changed", label: "When status changes" },
  { value: "priority.changed", label: "When priority changes" },
  { value: "assignee.changed", label: "When assignee changes" },
  { value: "team.changed", label: "When assigned team changes" },
];

const FIELD_OPTIONS = [
  { value: "subject", label: "Subject" },
  { value: "body_text", label: "Message Body" },
  { value: "customer_email", label: "Customer Email" },
  { value: "customer_domain", label: "Customer Domain" },
  { value: "mailbox_id", label: "Mailbox" },
  { value: "status", label: "Current Status" },
  { value: "priority", label: "Current Priority" },
  { value: "assigned_user_id", label: "Assigned Agent" },
  { value: "conversation_tags", label: "Tags" },
  { value: "has_attachments", label: "Has Attachments" },
];

const OPERATOR_OPTIONS: Record<string, Array<{ value: string; label: string }>> = {
  text: [
    { value: "contains", label: "contains" },
    { value: "not_contains", label: "does not contain" },
    { value: "equals", label: "equals" },
    { value: "not_equals", label: "does not equal" },
    { value: "starts_with", label: "starts with" },
    { value: "ends_with", label: "ends with" },
    { value: "matches_regex", label: "matches regex" },
    { value: "is_empty", label: "is empty" },
    { value: "is_not_empty", label: "is not empty" },
  ],
  select: [
    { value: "equals", label: "is" },
    { value: "not_equals", label: "is not" },
    { value: "in", label: "is any of" },
  ],
  boolean: [
    { value: "equals", label: "is" },
  ],
};

const ACTION_OPTIONS = [
  { value: "assign_agent", label: "Assign to Agent" },
  { value: "assign_team", label: "Route to Team" },
  { value: "unassign", label: "Unassign Ticket" },
  { value: "set_status", label: "Change Status" },
  { value: "set_priority", label: "Set Priority" },
  { value: "add_tags", label: "Add Tags" },
  { value: "remove_tags", label: "Remove Tags" },
  { value: "add_internal_note", label: "Add Internal Note" },
  { value: "send_auto_reply", label: "Send Auto-Reply" },
  { value: "send_slack_or_email_alert", label: "Send Email Alert" },
  { value: "star_conversation", label: "Star Conversation" },
  { value: "move_to_mailbox", label: "Transfer to Mailbox" },
  { value: "trigger_webhook", label: "Trigger Webhook" },
  { value: "stop_processing", label: "Stop Processing Further Rules" },
];

export function WorkflowEditorDrawer({
  isOpen,
  workflowId,
  onClose,
  onSaved,
  availableMailboxes = [],
  availableTeams = [],
  availableAgents = [],
}: WorkflowEditorDrawerProps) {
  const [isLoading, setIsLoading] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [triggerType, setTriggerType] = React.useState("conversation.created");
  const [isActive, setIsActive] = React.useState(true);
  const [runOncePerConversation, setRunOncePerConversation] = React.useState(false);
  const [delaySeconds, setDelaySeconds] = React.useState(0);

  const [conditions, setConditions] = React.useState<WorkflowConditionInput[]>([
    {
      groupIndex: 0,
      logicalOperator: "AND",
      field: "subject",
      operator: "contains",
      value: "",
    },
  ]);

  const [actions, setActions] = React.useState<WorkflowActionInput[]>([
    {
      stepOrder: 0,
      actionType: "set_priority",
      actionPayload: { priority: "high" },
    },
  ]);

  // Load existing workflow
  React.useEffect(() => {
    if (!isOpen) return;

    if (!workflowId) {
      // Reset form for create
      setName("");
      setDescription("");
      setTriggerType("conversation.created");
      setIsActive(true);
      setRunOncePerConversation(false);
      setDelaySeconds(0);
      setConditions([
        {
          groupIndex: 0,
          logicalOperator: "AND",
          field: "subject",
          operator: "contains",
          value: "",
        },
      ]);
      setActions([
        {
          stepOrder: 0,
          actionType: "set_priority",
          actionPayload: { priority: "high" },
        },
      ]);
      setError(null);
      return;
    }

    setIsLoading(true);
    fetch(`/api/workflows/${workflowId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.workflow) {
          const wf = data.workflow;
          setName(wf.name || "");
          setDescription(wf.description || "");
          setTriggerType(wf.triggerType || "conversation.created");
          setIsActive(wf.isActive ?? true);
          setRunOncePerConversation(Boolean(wf.runOncePerConversation));
          setDelaySeconds(Number(wf.delaySeconds || 0));
          if (Array.isArray(wf.conditions) && wf.conditions.length > 0) {
            setConditions(wf.conditions);
          }
          if (Array.isArray(wf.actions) && wf.actions.length > 0) {
            setActions(wf.actions);
          }
        }
      })
      .catch((err) => setError(err.message || "Failed to load workflow"))
      .finally(() => setIsLoading(false));
  }, [isOpen, workflowId]);

  if (!isOpen) return null;

  const handleAddCondition = () => {
    setConditions((prev) => [
      ...prev,
      {
        groupIndex: 0,
        logicalOperator: "AND",
        field: "subject",
        operator: "contains",
        value: "",
      },
    ]);
  };

  const handleRemoveCondition = (index: number) => {
    setConditions((prev) => prev.filter((_, i) => i !== index));
  };

  const handleUpdateCondition = (
    index: number,
    key: keyof WorkflowConditionInput,
    val: unknown
  ) => {
    setConditions((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [key]: val };
      return copy;
    });
  };

  const handleAddAction = () => {
    setActions((prev) => [
      ...prev,
      {
        stepOrder: prev.length,
        actionType: "set_status",
        actionPayload: { status: "open" },
      },
    ]);
  };

  const handleRemoveAction = (index: number) => {
    setActions((prev) => prev.filter((_, i) => i !== index));
  };

  const handleUpdateAction = (
    index: number,
    actionType: string,
    actionPayload: Record<string, unknown>
  ) => {
    setActions((prev) => {
      const copy = [...prev];
      copy[index] = {
        stepOrder: index,
        actionType,
        actionPayload,
      };
      return copy;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Workflow name is required.");
      return;
    }
    if (actions.length === 0) {
      setError("At least one action is required.");
      return;
    }

    setIsSaving(true);
    setError(null);

    const payload = {
      name: name.trim(),
      description: description.trim() || null,
      triggerType,
      isActive,
      runOncePerConversation,
      delaySeconds,
      conditions,
      actions,
    };

    try {
      const url = workflowId ? `/api/workflows/${workflowId}` : "/api/workflows";
      const method = workflowId ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Failed to save workflow");
      }

      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error saving workflow");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-end bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <Zap className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {workflowId ? "Edit Workflow Rule" : "Create Workflow Automation"}
              </h2>
              <p className="text-xs text-slate-500">
                Automate ticket routing, triage, tagging, and updates.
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

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {isLoading ? (
            <div className="flex h-64 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
            </div>
          ) : (
            <form id="workflow-form" onSubmit={handleSave} className="space-y-6">
              {/* Basic Info */}
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-semibold text-slate-700">
                    Workflow Name <span className="text-red-500">*</span>
                  </label>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. VIP Customer Urgent Escalation"
                    className="mt-1 h-9 text-xs"
                    required
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">
                    Description
                  </label>
                  <Input
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Optional notes on what this rule handles..."
                    className="mt-1 h-9 text-xs"
                  />
                </div>
              </div>

              {/* Trigger */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Trigger Event
                </label>
                <select
                  value={triggerType}
                  onChange={(e) => setTriggerType(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 shadow-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {TRIGGER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Conditions Section */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Conditions (WHEN)
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      {conditions.length} rule{conditions.length !== 1 ? "s" : ""}
                    </Badge>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddCondition}
                    className="h-7 text-xs"
                  >
                    <Plus className="mr-1 h-3 w-3" />
                    Add Condition
                  </Button>
                </div>

                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
                  {conditions.map((cond, idx) => (
                    <div
                      key={idx}
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-100 bg-slate-50/60 p-2.5"
                    >
                      {/* Logical operator selector for rows after the first */}
                      {idx > 0 && (
                        <select
                          value={cond.logicalOperator}
                          onChange={(e) =>
                            handleUpdateCondition(
                              idx,
                              "logicalOperator",
                              e.target.value as "AND" | "OR"
                            )
                          }
                          className="h-8 rounded border border-slate-300 bg-white px-2 text-[11px] font-bold text-blue-700 focus:outline-none"
                        >
                          <option value="AND">AND</option>
                          <option value="OR">OR</option>
                        </select>
                      )}

                      {/* Field */}
                      <select
                        value={cond.field}
                        onChange={(e) =>
                          handleUpdateCondition(idx, "field", e.target.value)
                        }
                        className="h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                      >
                        {FIELD_OPTIONS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>

                      {/* Operator */}
                      <select
                        value={cond.operator}
                        onChange={(e) =>
                          handleUpdateCondition(idx, "operator", e.target.value)
                        }
                        className="h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                      >
                        {cond.field === "mailbox_id" ||
                        cond.field === "status" ||
                        cond.field === "priority" ||
                        cond.field === "assigned_user_id"
                          ? OPERATOR_OPTIONS.select.map((op) => (
                              <option key={op.value} value={op.value}>
                                {op.label}
                              </option>
                            ))
                          : cond.field === "has_attachments"
                          ? OPERATOR_OPTIONS.boolean.map((op) => (
                              <option key={op.value} value={op.value}>
                                {op.label}
                              </option>
                            ))
                          : OPERATOR_OPTIONS.text.map((op) => (
                              <option key={op.value} value={op.value}>
                                {op.label}
                              </option>
                            ))}
                      </select>

                      {/* Value Input */}
                      {cond.field === "mailbox_id" ? (
                        <select
                          value={String(cond.value || "")}
                          onChange={(e) =>
                            handleUpdateCondition(idx, "value", e.target.value)
                          }
                          className="h-8 flex-1 min-w-[140px] rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800 focus:outline-none"
                        >
                          <option value="">Select Mailbox...</option>
                          {availableMailboxes.map((mb) => (
                            <option key={mb.id} value={mb.id}>
                              {mb.name}
                            </option>
                          ))}
                        </select>
                      ) : cond.field === "status" ? (
                        <select
                          value={String(cond.value || "open")}
                          onChange={(e) =>
                            handleUpdateCondition(idx, "value", e.target.value)
                          }
                          className="h-8 flex-1 min-w-[120px] rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800 focus:outline-none"
                        >
                          <option value="open">Open</option>
                          <option value="pending">Pending</option>
                          <option value="closed">Closed</option>
                          <option value="spam">Spam</option>
                        </select>
                      ) : cond.field === "priority" ? (
                        <select
                          value={String(cond.value || "normal")}
                          onChange={(e) =>
                            handleUpdateCondition(idx, "value", e.target.value)
                          }
                          className="h-8 flex-1 min-w-[120px] rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800 focus:outline-none"
                        >
                          <option value="low">Low</option>
                          <option value="normal">Normal</option>
                          <option value="high">High</option>
                          <option value="urgent">Urgent</option>
                        </select>
                      ) : cond.field === "has_attachments" ? (
                        <select
                          value={String(cond.value || "true")}
                          onChange={(e) =>
                            handleUpdateCondition(
                              idx,
                              "value",
                              e.target.value === "true"
                            )
                          }
                          className="h-8 flex-1 min-w-[100px] rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800 focus:outline-none"
                        >
                          <option value="true">True (Yes)</option>
                          <option value="false">False (No)</option>
                        </select>
                      ) : (
                        <Input
                          value={String(cond.value ?? "")}
                          onChange={(e) =>
                            handleUpdateCondition(idx, "value", e.target.value)
                          }
                          placeholder="Target value..."
                          className="h-8 flex-1 min-w-[140px] text-xs"
                        />
                      )}

                      {/* Delete Condition Button */}
                      {conditions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveCondition(idx)}
                          className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Actions Section */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Actions Pipeline (THEN)
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      {actions.length} action{actions.length !== 1 ? "s" : ""}
                    </Badge>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddAction}
                    className="h-7 text-xs"
                  >
                    <Plus className="mr-1 h-3 w-3" />
                    Add Action
                  </Button>
                </div>

                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
                  {actions.map((act, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-slate-100 bg-slate-50/70 p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-100 text-[10px] font-bold text-blue-700">
                            {idx + 1}
                          </span>
                          <select
                            value={act.actionType}
                            onChange={(e) =>
                              handleUpdateAction(idx, e.target.value, {})
                            }
                            className="h-8 rounded border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 focus:outline-none"
                          >
                            {ACTION_OPTIONS.map((a) => (
                              <option key={a.value} value={a.value}>
                                {a.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        {actions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveAction(idx)}
                            className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      {/* Dynamic Action Payload Controls */}
                      <div className="pt-1">
                        {act.actionType === "assign_agent" && (
                          <select
                            value={String(act.actionPayload?.userId || "")}
                            onChange={(e) =>
                              handleUpdateAction(idx, act.actionType, {
                                userId: e.target.value,
                              })
                            }
                            className="w-full h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                          >
                            <option value="">Select Agent...</option>
                            {availableAgents.map((ag) => (
                              <option key={ag.id} value={ag.id}>
                                {ag.name}
                              </option>
                            ))}
                          </select>
                        )}

                        {act.actionType === "assign_team" && (
                          <select
                            value={String(act.actionPayload?.teamId || "")}
                            onChange={(e) =>
                              handleUpdateAction(idx, act.actionType, {
                                teamId: e.target.value,
                              })
                            }
                            className="w-full h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                          >
                            <option value="">Select Team...</option>
                            {availableTeams.map((tm) => (
                              <option key={tm.id} value={tm.id}>
                                {tm.name}
                              </option>
                            ))}
                          </select>
                        )}

                        {act.actionType === "set_status" && (
                          <select
                            value={String(act.actionPayload?.status || "open")}
                            onChange={(e) =>
                              handleUpdateAction(idx, act.actionType, {
                                status: e.target.value,
                              })
                            }
                            className="w-full h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                          >
                            <option value="open">Open</option>
                            <option value="pending">Pending</option>
                            <option value="closed">Closed</option>
                            <option value="spam">Spam</option>
                          </select>
                        )}

                        {act.actionType === "set_priority" && (
                          <select
                            value={String(act.actionPayload?.priority || "high")}
                            onChange={(e) =>
                              handleUpdateAction(idx, act.actionType, {
                                priority: e.target.value,
                              })
                            }
                            className="w-full h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                          >
                            <option value="low">Low</option>
                            <option value="normal">Normal</option>
                            <option value="high">High</option>
                            <option value="urgent">Urgent</option>
                          </select>
                        )}

                        {act.actionType === "add_tags" && (
                          <Input
                            value={String(
                              Array.isArray(act.actionPayload?.tagNames)
                                ? act.actionPayload.tagNames.join(", ")
                                : act.actionPayload?.tags || ""
                            )}
                            onChange={(e) =>
                              handleUpdateAction(idx, act.actionType, {
                                tagNames: e.target.value
                                  .split(",")
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder="Comma-separated tags (e.g. billing, urgent, vip)"
                            className="h-8 text-xs"
                          />
                        )}

                        {act.actionType === "remove_tags" && (
                          <Input
                            value={String(
                              Array.isArray(act.actionPayload?.tagNames)
                                ? act.actionPayload.tagNames.join(", ")
                                : act.actionPayload?.tags || ""
                            )}
                            onChange={(e) =>
                              handleUpdateAction(idx, act.actionType, {
                                tagNames: e.target.value
                                  .split(",")
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder="Comma-separated tags to remove"
                            className="h-8 text-xs"
                          />
                        )}

                        {act.actionType === "add_internal_note" && (
                          <textarea
                            value={String(act.actionPayload?.body || "")}
                            onChange={(e) =>
                              handleUpdateAction(idx, act.actionType, {
                                body: e.target.value,
                              })
                            }
                            placeholder="Internal note body. Placeholders allowed: {%customer.first_name%}, {%conversation.number%}"
                            rows={3}
                            className="w-full rounded-md border border-slate-300 p-2 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                          />
                        )}

                        {act.actionType === "send_auto_reply" && (
                          <textarea
                            value={String(act.actionPayload?.bodyText || "")}
                            onChange={(e) =>
                              handleUpdateAction(idx, act.actionType, {
                                bodyText: e.target.value,
                              })
                            }
                            placeholder="Auto-reply message sent to customer. Placeholders: {%customer.first_name%}, {%conversation.subject%}"
                            rows={3}
                            className="w-full rounded-md border border-slate-300 p-2 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                          />
                        )}

                        {act.actionType === "send_slack_or_email_alert" && (
                          <div className="space-y-2">
                            <Input
                              type="email"
                              value={String(act.actionPayload?.target || "")}
                              onChange={(e) =>
                                handleUpdateAction(idx, act.actionType, {
                                  ...act.actionPayload,
                                  target: e.target.value,
                                })
                              }
                              placeholder="Recipient email address (e.g. ops@company.com)"
                              className="h-8 text-xs"
                            />
                            <textarea
                              value={String(act.actionPayload?.message || "")}
                              onChange={(e) =>
                                handleUpdateAction(idx, act.actionType, {
                                  ...act.actionPayload,
                                  message: e.target.value,
                                })
                              }
                              placeholder="Alert email body. Placeholders: {%customer.email%}, {%conversation.subject%}"
                              rows={2}
                              className="w-full rounded-md border border-slate-300 p-2 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500"
                            />
                          </div>
                        )}

                        {act.actionType === "move_to_mailbox" && (
                          <select
                            value={String(
                              act.actionPayload?.targetMailboxId || ""
                            )}
                            onChange={(e) =>
                              handleUpdateAction(idx, act.actionType, {
                                targetMailboxId: e.target.value,
                              })
                            }
                            className="w-full h-8 rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                          >
                            <option value="">Select Destination Mailbox...</option>
                            {availableMailboxes.map((mb) => (
                              <option key={mb.id} value={mb.id}>
                                {mb.name}
                              </option>
                            ))}
                          </select>
                        )}

                        {act.actionType === "trigger_webhook" && (
                          <Input
                            value={String(act.actionPayload?.url || "")}
                            onChange={(e) =>
                              handleUpdateAction(idx, act.actionType, {
                                url: e.target.value,
                              })
                            }
                            placeholder="https://your-crm.com/api/ticket-hook"
                            className="h-8 text-xs"
                          />
                        )}

                        {act.actionType === "stop_processing" && (
                          <p className="text-[11px] text-slate-500 italic">
                            Halts execution so lower-priority workflow rules will not run on this ticket.
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Execution Safeguards */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Execution Options & Safeguards
                </span>
                <div className="space-y-2">
                  <label className="flex items-center gap-2.5 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>Workflow is Active</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={runOncePerConversation}
                      onChange={(e) =>
                        setRunOncePerConversation(e.target.checked)
                      }
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <div>
                      <span>Run only once per conversation</span>
                      <p className="text-[11px] text-slate-500">
                        Prevents re-running this rule if customer sends further replies to the same ticket.
                      </p>
                    </div>
                  </label>

                  <div className="pt-1">
                    <label className="block text-xs font-medium text-slate-800 mb-1">
                      Execution Delay (seconds)
                    </label>
                    <Input
                      type="number"
                      min={0}
                      step={10}
                      value={delaySeconds}
                      onChange={(e) =>
                        setDelaySeconds(Math.max(0, Number(e.target.value || 0)))
                      }
                      className="h-8 w-40 text-xs"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      0 runs immediately; values &gt; 0 delay execution via background queue.
                    </p>
                  </div>
                </div>
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-3">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="workflow-form"
            size="sm"
            disabled={isSaving || isLoading}
            className="bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
          >
            {isSaving ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <Check className="mr-1.5 h-3.5 w-3.5" />
                {workflowId ? "Save Changes" : "Create Workflow"}
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}


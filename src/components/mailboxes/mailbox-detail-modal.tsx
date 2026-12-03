"use client";

import * as React from "react";
import {
  Clock,
  KeyRound,
  Mail,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { getTimezoneLabel } from "@/lib/timezones";

interface MailboxDetailModalProps {
  mailboxId: string | null;
  onClose: () => void;
  onUpdated: () => void;
}

interface AgentPermissionRow {
  userId: string;
  name: string;
  email: string;
  roleName: string;
  isAdmin: boolean;
  canView: boolean;
  canReply: boolean;
  canAssign: boolean;
  canManageSettings: boolean;
}

interface TeamPermissionRow {
  teamId: string;
  name: string;
  description: string;
  canView: boolean;
  canReply: boolean;
  canAssign: boolean;
  canManageSettings: boolean;
}

export function MailboxDetailModal({
  mailboxId,
  onClose,
  onUpdated,
}: MailboxDetailModalProps) {
  const [activeTab, setActiveTab] = React.useState<
    "general" | "signature" | "autoreply" | "permissions"
  >("general");

  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  // General state
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [purpose, setPurpose] = React.useState("");
  const [defaultTeamId, setDefaultTeamId] = React.useState("");
  const [businessHoursId, setBusinessHoursId] = React.useState("");
  const [defaultSlaPolicyId, setDefaultSlaPolicyId] = React.useState("");
  const [aliasesText, setAliasesText] = React.useState("");
  const [autoBcc, setAutoBcc] = React.useState("");
  const [fromNameMode, setFromNameMode] = React.useState("mailbox");
  const [fromNameCustom, setFromNameCustom] = React.useState("");
  const [defaultReplyStatus, setDefaultReplyStatus] = React.useState("pending");
  const [defaultAssigneeMode, setDefaultAssigneeMode] = React.useState(
    "replying_if_unassigned"
  );
  const [csatEnabled, setCsatEnabled] = React.useState(true);
  const [csatPlacement, setCsatPlacement] = React.useState("on_close");
  const [dataRetentionDays, setDataRetentionDays] = React.useState("forever");

  // Options for dropdowns
  const [availableTeams, setAvailableTeams] = React.useState<
    Array<{ id: string; name: string }>
  >([]);
  const [availableBusinessHours, setAvailableBusinessHours] = React.useState<
    Array<{ id: string; name: string; timezone?: string }>
  >([]);
  const [availableSlaPolicies, setAvailableSlaPolicies] = React.useState<
    Array<{ id: string; name: string }>
  >([]);
  const [availableEmailTemplates, setAvailableEmailTemplates] = React.useState<
    Array<{ id: string; name: string; isDefault: boolean }>
  >([]);
  const [emailTemplateMode, setEmailTemplateMode] = React.useState<
    "default" | "custom" | "none"
  >("default");
  const [emailTemplateId, setEmailTemplateId] = React.useState<string>("");

  // Signature state
  const [signatureHtml, setSignatureHtml] = React.useState("");
  const [signaturePrecedence, setSignaturePrecedence] = React.useState(
    "agent_then_mailbox"
  );

  // Auto-Reply state
  const [autoReplyEnabled, setAutoReplyEnabled] = React.useState(false);
  const [autoReplySubject, setAutoReplySubject] = React.useState("");
  const [autoReplyBodyHtml, setAutoReplyBodyHtml] = React.useState("");
  const [autoReplyOnlyOutsideHours, setAutoReplyOnlyOutsideHours] = React.useState(false);

  // Permissions state
  const [permissions, setPermissions] = React.useState<AgentPermissionRow[]>([]);
  const [teamPermissions, setTeamPermissions] = React.useState<TeamPermissionRow[]>([]);

  // Load mailbox details
  React.useEffect(() => {
    if (!mailboxId) return;
    setLoading(true);

    Promise.all([
      fetch(`/api/mailboxes/${mailboxId}`).then((r) => r.json()),
      fetch(`/api/mailboxes/${mailboxId}/permissions`).then((r) => r.json()),
    ])
      .then(([mbData, permData]) => {
        if (mbData?.mailbox) {
          const mb = mbData.mailbox;
          setName(mb.name || "");
          setEmail(mb.email || "");
          setPurpose(mb.purpose || "");
          setDefaultTeamId(mb.defaultTeamId || "");
          setBusinessHoursId(mb.businessHoursId || "");
          setDefaultSlaPolicyId(mb.defaultSlaPolicyId || "");
          setAliasesText(
            Array.isArray(mb.aliases) ? mb.aliases.join(", ") : ""
          );
          setAutoBcc(mb.autoBcc || "");
          setFromNameMode(mb.fromNameMode || "mailbox");
          setFromNameCustom(mb.fromNameCustom || "");
          setDefaultReplyStatus(mb.defaultReplyStatus || "pending");
          setDefaultAssigneeMode(
            mb.defaultAssigneeMode || "replying_if_unassigned"
          );
          setCsatEnabled(mb.csatEnabled !== false);
          setCsatPlacement(mb.csatPlacement || "on_close");
          setDataRetentionDays(mb.dataRetentionDays || "forever");
          setSignatureHtml(mb.signatureHtml || "");
          setSignaturePrecedence(
            mb.signaturePrecedence || "agent_then_mailbox"
          );
          setEmailTemplateMode(mb.emailTemplateMode || "default");
          setEmailTemplateId(mb.emailTemplateId || "");
          setAutoReplyEnabled(Boolean(mb.autoReplyEnabled));
          setAutoReplySubject(mb.autoReplySubject || "");
          setAutoReplyBodyHtml(mb.autoReplyBodyHtml || "");
          setAutoReplyOnlyOutsideHours(Boolean(mb.autoReplyOnlyOutsideHours));
        }

        if (mbData?.options) {
          if (Array.isArray(mbData.options.teams)) {
            setAvailableTeams(mbData.options.teams);
          }
          if (Array.isArray(mbData.options.businessHours)) {
            setAvailableBusinessHours(mbData.options.businessHours);
          }
          if (Array.isArray(mbData.options.slaPolicies)) {
            setAvailableSlaPolicies(mbData.options.slaPolicies);
          }
          if (Array.isArray(mbData.options.emailTemplates)) {
            setAvailableEmailTemplates(mbData.options.emailTemplates);
          }
        }

        if (permData?.permissions) {
          setPermissions(permData.permissions);
        }
        if (permData?.teamPermissions) {
          setTeamPermissions(permData.teamPermissions);
        }
      })
      .catch((err) => console.error("Failed to load mailbox:", err))
      .finally(() => setLoading(false));
  }, [mailboxId]);

  if (!mailboxId) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    try {
      // 1. Save mailbox settings
      const settingsRes = await fetch(`/api/mailboxes/${mailboxId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          purpose,
          defaultTeamId: defaultTeamId || null,
          businessHoursId: businessHoursId || null,
          defaultSlaPolicyId: defaultSlaPolicyId || null,
          aliases: aliasesText
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          autoBcc,
          fromNameMode,
          fromNameCustom,
          defaultReplyStatus,
          defaultAssigneeMode,
          csatEnabled,
          csatPlacement,
          dataRetentionDays,
          signatureHtml,
          signaturePrecedence,
          emailTemplateMode,
          emailTemplateId:
            emailTemplateMode === "custom" ? emailTemplateId || null : null,
          autoReplyEnabled,
          autoReplySubject,
          autoReplyBodyHtml,
          autoReplyOnlyOutsideHours,
        }),
      });
      if (!settingsRes.ok) {
        const data = await settingsRes.json().catch(() => null);
        throw new Error(data?.error || "Failed to save mailbox settings.");
      }

      // 2. Save permissions for agents & teams
      await fetch(`/api/mailboxes/${mailboxId}/permissions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ permissions, teamPermissions }),
      });

      onUpdated();
      onClose();
    } catch (error) {
      alert(
        error instanceof Error
          ? error.message
          : "Error saving mailbox settings."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    if (
      !confirm(
        `Are you sure you want to disconnect ${name} (${email})? Historical conversations will be preserved, but new email synchronization will be halted.`
      )
    ) {
      return;
    }

    try {
      await fetch(`/api/mailboxes/${mailboxId}`, { method: "DELETE" });
      onUpdated();
      onClose();
    } catch {
      alert("Error disconnecting mailbox.");
    }
  };

  const insertVariable = (variable: string) => {
    setSignatureHtml((prev) => `${prev} ${variable}`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
      <div className="flex h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 font-bold text-white text-sm">
              <Mail className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-slate-900">{name || "Mailbox Settings"}</h2>
                <Badge variant="success">Connected</Badge>
              </div>
              <p className="text-xs text-slate-500">{email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-600 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab navigation */}
        <div className="flex border-b border-slate-200 px-6 bg-white">
          {[
            { id: "general", label: "General & Identity", icon: Mail },
            { id: "signature", label: "Email Signature", icon: Sparkles },
            { id: "autoreply", label: "Auto-Reply / Out of Office", icon: Clock },
            { id: "permissions", label: "Agent Access & Permissions", icon: Users },
          ].map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={`flex items-center gap-2 border-b-2 px-4 py-3 text-xs font-semibold cursor-pointer transition-colors ${
                  isSelected
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <div className="py-20 text-center text-xs text-slate-400">
              Loading mailbox settings...
            </div>
          ) : (
            <form id="mailbox-settings-form" onSubmit={handleSave} className="space-y-5">
              {/* TAB 1: GENERAL */}
              {activeTab === "general" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Mailbox Display Name
                      </label>
                      <Input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Primary Email Address
                      </label>
                      <Input
                        value={email}
                        readOnly
                        className="bg-slate-50 text-slate-500 cursor-not-allowed"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Mailbox Purpose / Department
                      </label>
                      <Input
                        value={purpose}
                        onChange={(e) => setPurpose(e.target.value)}
                        placeholder="e.g. General Customer Support"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Auto-BCC Address (Optional)
                      </label>
                      <Input
                        value={autoBcc}
                        onChange={(e) => setAutoBcc(e.target.value)}
                        placeholder="e.g. archive@company.com"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Mailbox Aliases (Comma-separated)
                    </label>
                    <Input
                      value={aliasesText}
                      onChange={(e) => setAliasesText(e.target.value)}
                      placeholder="e.g. help@company.com, care@company.com"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        From Name Mode
                      </label>
                      <select
                        value={fromNameMode}
                        onChange={(e) => setFromNameMode(e.target.value)}
                        className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="mailbox">Mailbox Name (e.g. &quot;{name}&quot;)</option>
                        <option value="agent">Replying Agent (e.g. &quot;Alex Rivera ({name})&quot;)</option>
                        <option value="custom">Custom Sender Name</option>
                      </select>
                      {fromNameMode === "custom" && (
                        <Input
                          value={fromNameCustom}
                          onChange={(e) => setFromNameCustom(e.target.value)}
                          placeholder="Custom From Name..."
                          className="mt-2 h-8 text-xs"
                        />
                      )}
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Default Status After Agent Reply
                      </label>
                      <select
                        value={defaultReplyStatus}
                        onChange={(e) => setDefaultReplyStatus(e.target.value)}
                        className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="pending">Mark as Pending (Waiting on Customer)</option>
                        <option value="closed">Mark as Closed</option>
                        <option value="open">Keep Open / Active</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Default Assigned Team
                      </label>
                      <select
                        value={defaultTeamId}
                        onChange={(e) => setDefaultTeamId(e.target.value)}
                        className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="">No Default Team (Unassigned)</option>
                        {availableTeams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Business Hours Schedule
                      </label>
                      <select
                        value={businessHoursId}
                        onChange={(e) => setBusinessHoursId(e.target.value)}
                        className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="">Organization Default (24/7)</option>
                        {availableBusinessHours.map((bh) => (
                          <option key={bh.id} value={bh.id}>
                            {bh.name} {bh.timezone ? `· ${getTimezoneLabel(bh.timezone)}` : ""}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Default SLA Policy
                      </label>
                      <select
                        value={defaultSlaPolicyId}
                        onChange={(e) => setDefaultSlaPolicyId(e.target.value)}
                        className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="">Auto-Match by SLA Rules</option>
                        {availableSlaPolicies.map((pol) => (
                          <option key={pol.id} value={pol.id}>
                            {pol.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Auto-Assignment on Reply
                      </label>
                      <select
                        value={defaultAssigneeMode}
                        onChange={(e) => setDefaultAssigneeMode(e.target.value)}
                        className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="replying_if_unassigned">Assign to Replying Agent (if Unassigned)</option>
                        <option value="replying_agent">Always Assign to Replying Agent</option>
                        <option value="anyone">Leave Unchanged (Anyone)</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        CSAT Rating Survey
                      </label>
                      <select
                        value={csatEnabled ? csatPlacement : "disabled"}
                        onChange={(e) => {
                          if (e.target.value === "disabled") {
                            setCsatEnabled(false);
                          } else {
                            setCsatEnabled(true);
                            setCsatPlacement(e.target.value);
                          }
                        }}
                        className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="on_close">Enabled (Send on Ticket Close)</option>
                        <option value="in_signature">Enabled (In Email Signature)</option>
                        <option value="disabled">Disabled</option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Data Retention Policy
                      </label>
                      <select
                        value={dataRetentionDays}
                        onChange={(e) => setDataRetentionDays(e.target.value)}
                        className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="forever">Keep Forever</option>
                        <option value="365">365 Days (1 Year)</option>
                        <option value="180">180 Days (6 Months)</option>
                        <option value="90">90 Days</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Branded Email Layout Template
                    </label>
                    <select
                      value={
                        emailTemplateMode === "none"
                          ? "none"
                          : emailTemplateMode === "custom" && emailTemplateId
                          ? `custom:${emailTemplateId}`
                          : "default"
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === "none") {
                          setEmailTemplateMode("none");
                          setEmailTemplateId("");
                        } else if (val.startsWith("custom:")) {
                          setEmailTemplateMode("custom");
                          setEmailTemplateId(val.replace("custom:", ""));
                        } else {
                          setEmailTemplateMode("default");
                          setEmailTemplateId("");
                        }
                      }}
                      className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                    >
                      <option value="default">
                        Use Workspace Default Layout (if configured)
                      </option>
                      <option value="none">Plain (No Branded Wrapper)</option>
                      {availableEmailTemplates.map((tpl) => (
                        <option key={tpl.id} value={`custom:${tpl.id}`}>
                          {tpl.name}
                          {tpl.isDefault ? " (Workspace Default)" : ""}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-[11px] text-slate-400">
                      Configure reusable layouts &amp; brand colors in Settings → Email Templates &amp; Branding.
                    </p>
                  </div>

                  <div className="rounded-lg border border-red-200 bg-red-50/50 p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-red-900">
                      <ShieldAlert className="h-4 w-4 text-red-600" />
                      <span>Disconnect Mailbox</span>
                    </div>
                    <p className="text-[11px] text-red-700">
                      Disconnects Google OAuth token synchronization. Existing customer conversation threads and history will remain safely intact.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleDisconnect}
                      className="border-red-300 text-red-700 hover:bg-red-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Disconnect Mailbox
                    </Button>
                  </div>
                </div>
              )}

              {/* TAB 2: SIGNATURE */}
              {activeTab === "signature" && (
                <div className="space-y-4">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Signature Precedence Rule
                    </label>
                    <select
                      value={signaturePrecedence}
                      onChange={(e) => setSignaturePrecedence(e.target.value)}
                      className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                    >
                      <option value="agent_then_mailbox">Personal Agent Signature (fallback to Mailbox Signature)</option>
                      <option value="mailbox_only">Mailbox Signature Only</option>
                      <option value="agent_only">Personal Agent Signature Only</option>
                      <option value="none">No Signature</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Email Signature HTML
                    </label>
                    <p className="mb-2 text-[11px] text-slate-500">
                      Appended to outbound replies sent from this mailbox. Use dynamic variable tags below.
                    </p>
                    <textarea
                      rows={6}
                      value={signatureHtml}
                      onChange={(e) => setSignatureHtml(e.target.value)}
                      className="w-full rounded-md border border-slate-200 p-3 font-mono text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <span className="text-xs font-semibold text-slate-700">
                      Click to insert placeholder tags:
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {[
                        "{%agent.name%}",
                        "{%agent.email%}",
                        "{%mailbox.name%}",
                        "{%mailbox.email%}",
                        "{%customer.first_name%}",
                      ].map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => insertVariable(tag)}
                          className="rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-700 hover:bg-blue-50 hover:text-blue-700 cursor-pointer"
                        >
                          + {tag}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                    <span className="block text-xs font-semibold text-slate-700 mb-1">
                      Rendered Preview:
                    </span>
                    <div
                      className="rounded border border-slate-200 bg-white p-3 text-xs text-slate-700"
                      dangerouslySetInnerHTML={{
                        __html: signatureHtml
                          .replace(/{%agent.name%}/g, "Alex Rivera")
                          .replace(/{%agent.email%}/g, "alex@company.com")
                          .replace(/{%mailbox.name%}/g, name)
                          .replace(/{%mailbox.email%}/g, email)
                          .replace(/{%customer.first_name%}/g, "Jordan"),
                      }}
                    />
                  </div>
                </div>
              )}

              {/* TAB 3: AUTO-REPLY */}
              {activeTab === "autoreply" && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3.5">
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        Enable Automated Confirmation / Auto-Reply
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Sends an immediate receipt reply when a customer opens a new conversation.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={autoReplyEnabled}
                      onChange={(e) => setAutoReplyEnabled(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                  </div>

                  {autoReplyEnabled && (
                    <div className="space-y-3.5 pt-1">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Auto-Reply Subject
                        </label>
                        <Input
                          value={autoReplySubject}
                          onChange={(e) => setAutoReplySubject(e.target.value)}
                          placeholder="e.g. Thanks for reaching out! We received your request."
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          Auto-Reply Body (HTML)
                        </label>
                        <textarea
                          rows={5}
                          value={autoReplyBodyHtml}
                          onChange={(e) => setAutoReplyBodyHtml(e.target.value)}
                          placeholder="<p>Hi there,</p><p>We received your message and our support team will reply within 4 hours.</p>"
                          className="w-full rounded-md border border-slate-200 p-3 text-xs leading-relaxed text-slate-800 focus:border-blue-500 focus:outline-none"
                        />
                      </div>

                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoReplyOnlyOutsideHours}
                          onChange={(e) =>
                            setAutoReplyOnlyOutsideHours(e.target.checked)
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                        />
                        <span>
                          Only send auto-reply outside configured business hours (e.g. Evenings & Weekends)
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: PERMISSIONS */}
              {activeTab === "permissions" && (
                <div className="space-y-4">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      Agent & Team Access Control
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Configure which support agents and teams can view, reply, assign, or manage settings for {name}. Administrators always have full access.
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200 overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-4 py-2.5">Agent</th>
                          <th className="px-4 py-2.5">Role</th>
                          <th className="px-4 py-2.5 text-center">Can View</th>
                          <th className="px-4 py-2.5 text-center">Can Reply</th>
                          <th className="px-4 py-2.5 text-center">Can Assign</th>
                          <th className="px-4 py-2.5 text-center">Can Manage</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {permissions.map((p, idx) => (
                          <tr key={p.userId} className="hover:bg-slate-50">
                            <td className="px-4 py-2.5 font-medium text-slate-900">
                              {p.name}
                              <div className="text-[10px] text-slate-400">{p.email}</div>
                            </td>
                            <td className="px-4 py-2.5 text-slate-600">
                              <Badge variant={p.isAdmin ? "default" : "secondary"}>
                                {p.roleName}
                              </Badge>
                            </td>
                            <td className="px-4 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={p.canView}
                                disabled={p.isAdmin}
                                onChange={(e) => {
                                  const updated = [...permissions];
                                  updated[idx].canView = e.target.checked;
                                  setPermissions(updated);
                                }}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                              />
                            </td>
                            <td className="px-4 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={p.canReply}
                                disabled={p.isAdmin}
                                onChange={(e) => {
                                  const updated = [...permissions];
                                  updated[idx].canReply = e.target.checked;
                                  setPermissions(updated);
                                }}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                              />
                            </td>
                            <td className="px-4 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={p.canAssign}
                                disabled={p.isAdmin}
                                onChange={(e) => {
                                  const updated = [...permissions];
                                  updated[idx].canAssign = e.target.checked;
                                  setPermissions(updated);
                                }}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                              />
                            </td>
                            <td className="px-4 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={p.canManageSettings}
                                disabled={p.isAdmin}
                                onChange={(e) => {
                                  const updated = [...permissions];
                                  updated[idx].canManageSettings = e.target.checked;
                                  setPermissions(updated);
                                }}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {teamPermissions.length > 0 && (
                    <div className="space-y-2 pt-2">
                      <h4 className="text-xs font-bold text-slate-900">
                        Support Team Access Rules
                      </h4>
                      <div className="rounded-lg border border-slate-200 overflow-hidden">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                            <tr>
                              <th className="px-4 py-2.5">Support Team</th>
                              <th className="px-4 py-2.5 text-center">Can View</th>
                              <th className="px-4 py-2.5 text-center">Can Reply</th>
                              <th className="px-4 py-2.5 text-center">Can Assign</th>
                              <th className="px-4 py-2.5 text-center">Can Manage</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {teamPermissions.map((tp, idx) => (
                              <tr key={tp.teamId} className="hover:bg-slate-50">
                                <td className="px-4 py-2.5 font-medium text-slate-900">
                                  {tp.name}
                                  {tp.description && (
                                    <div className="text-[10px] text-slate-400">
                                      {tp.description}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 text-center">
                                  <input
                                    type="checkbox"
                                    checked={tp.canView}
                                    onChange={(e) => {
                                      const updated = [...teamPermissions];
                                      updated[idx].canView = e.target.checked;
                                      setTeamPermissions(updated);
                                    }}
                                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                                  />
                                </td>
                                <td className="px-4 py-2.5 text-center">
                                  <input
                                    type="checkbox"
                                    checked={tp.canReply}
                                    onChange={(e) => {
                                      const updated = [...teamPermissions];
                                      updated[idx].canReply = e.target.checked;
                                      setTeamPermissions(updated);
                                    }}
                                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                                  />
                                </td>
                                <td className="px-4 py-2.5 text-center">
                                  <input
                                    type="checkbox"
                                    checked={tp.canAssign}
                                    onChange={(e) => {
                                      const updated = [...teamPermissions];
                                      updated[idx].canAssign = e.target.checked;
                                      setTeamPermissions(updated);
                                    }}
                                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                                  />
                                </td>
                                <td className="px-4 py-2.5 text-center">
                                  <input
                                    type="checkbox"
                                    checked={tp.canManageSettings}
                                    onChange={(e) => {
                                      const updated = [...teamPermissions];
                                      updated[idx].canManageSettings = e.target.checked;
                                      setTeamPermissions(updated);
                                    }}
                                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                                  />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="mailbox-settings-form"
            size="sm"
            disabled={saving || loading}
            className="gap-1.5"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "Saving..." : "Save Mailbox Settings"}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}


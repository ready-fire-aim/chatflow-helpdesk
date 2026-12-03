"use client";

import * as React from "react";
import {
  AlertCircle,
  Check,
  CheckSquare,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  Shield,
  Square,
  Users,
  X,
} from "lucide-react";

interface EditUserModalProps {
  userId: string;
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
  availableTeams: Array<{ id: string; name: string }>;
}

interface MailboxPermissionState {
  mailboxId: string;
  name: string;
  email: string;
  canView: boolean;
  canReply: boolean;
  canAssign: boolean;
  canManageSettings: boolean;
}

export function EditUserModal({
  userId,
  isOpen,
  onClose,
  onSaved,
  availableTeams,
}: EditUserModalProps) {
  const [isLoading, setIsLoading] = React.useState(true);
  const [isSaving, setIsSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [isForcingLogout, setIsForcingLogout] = React.useState(false);
  const [forceLogoutMsg, setForceLogoutMsg] = React.useState<string | null>(null);

  const handleForceLogout = async () => {
    setIsForcingLogout(true);
    setForceLogoutMsg(null);
    setError(null);
    try {
      const res = await fetch(`/api/team/members/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceLogout: true }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Failed to force sign out user");
      }
      setForceLogoutMsg("All active sessions signed out immediately.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to force logout");
    } finally {
      setIsForcingLogout(false);
    }
  };

  // Form states
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [jobTitle, setJobTitle] = React.useState("");
  const [roleId, setRoleId] = React.useState("");
  const [rolesList, setRolesList] = React.useState<
    Array<{ id: string; slug: string; name: string; permissionCodes?: string[] }>
  >([]);
  const [assignedTeamIds, setAssignedTeamIds] = React.useState<string[]>([]);
  const [mailboxPermissions, setMailboxPermissions] = React.useState<
    MailboxPermissionState[]
  >([]);

  const GRANULAR_OVERRIDE_DEFS = React.useMemo(
    () => [
      {
        code: "kb.edit",
        label: "Knowledge Base: Create & Edit Drafts",
        description: "Create, edit, and organize help center articles and collections",
      },
      {
        code: "kb.publish",
        label: "Knowledge Base: Approve & Publish",
        description: "Publish knowledge base articles to the public portal",
      },
      {
        code: "reports.view",
        label: "Analytics & Reports",
        description: "View operational dashboards, CSAT, and export CSV reports",
      },
      {
        code: "customers.manage",
        label: "Customer Directory",
        description: "Edit customer profiles and merge duplicate customer records",
      },
      {
        code: "sla.manage",
        label: "SLA Policies & Business Hours",
        description: "Configure SLA targets, escalation rules, and holidays",
      },
      {
        code: "workflows.manage",
        label: "Automation Workflows",
        description: "Create, edit, and pause automated ticket routing rules",
      },
      {
        code: "mailboxes.manage",
        label: "Mailboxes & Gmail OAuth",
        description: "Connect, reauthorize, and configure Gmail Workspace mailboxes",
      },
      {
        code: "team.manage",
        label: "Team & Agent Management",
        description: "Invite agents, edit permissions, and manage support teams",
      },
    ],
    []
  );

  // Overrides map: code -> true (Allow) | false (Deny) | null (Inherit from Role)
  const [overridesMap, setOverridesMap] = React.useState<
    Record<string, boolean | null>
  >({});

  // Email Notifications (Off by default)
  const [emailNotificationsEnabled, setEmailNotificationsEnabled] =
    React.useState(false);

  const selectedRole = rolesList.find((r) => r.id === roleId);
  const isAdminRole = selectedRole?.slug === "admin";
  const roleDefaultPerms = new Set(selectedRole?.permissionCodes || []);

  const loadMemberData = React.useCallback(async () => {
    if (!userId || !isOpen) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/team/members/${userId}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to load team member data");
      }
      const data = await res.json();
      setName(data.member.name || "");
      setEmail(data.member.email || "");
      setJobTitle(data.member.jobTitle || "");
      setRoleId(data.member.roleId || "");
      setRolesList(data.availableRoles || []);
      setAssignedTeamIds(data.assignedTeamIds || []);
      setMailboxPermissions(data.mailboxPermissions || []);

      const nextOverrides: Record<string, boolean | null> = {};
      if (Array.isArray(data.userOverrides)) {
        for (const o of data.userOverrides) {
          nextOverrides[o.permissionCode] = Boolean(o.isGranted);
        }
      }
      setOverridesMap(nextOverrides);

      setEmailNotificationsEnabled(Boolean(data.emailNotificationsEnabled));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error loading user");
    } finally {
      setIsLoading(false);
    }
  }, [userId, isOpen]);

  React.useEffect(() => {
    if (isOpen) {
      loadMemberData();
    }
  }, [isOpen, loadMemberData]);

  const toggleTeam = (teamId: string) => {
    setAssignedTeamIds((prev) =>
      prev.includes(teamId)
        ? prev.filter((id) => id !== teamId)
        : [...prev, teamId]
    );
  };

  const updateMailboxPermission = (
    mailboxId: string,
    field: "canView" | "canReply" | "canAssign" | "canManageSettings",
    val: boolean
  ) => {
    setMailboxPermissions((prev) =>
      prev.map((mb) => {
        if (mb.mailboxId !== mailboxId) return mb;
        const updated = { ...mb, [field]: val };
        // If unchecking canView, uncheck reply/assign/manage
        if (field === "canView" && !val) {
          updated.canReply = false;
          updated.canAssign = false;
          updated.canManageSettings = false;
        }
        // If checking reply or assign, automatically check canView
        if ((field === "canReply" || field === "canAssign" || field === "canManageSettings") && val) {
          updated.canView = true;
        }
        return updated;
      })
    );
  };

  const handleSelectAllMailboxes = (grant: boolean) => {
    setMailboxPermissions((prev) =>
      prev.map((mb) => ({
        ...mb,
        canView: grant,
        canReply: grant,
        canAssign: grant,
        canManageSettings: grant,
      }))
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);

    try {
      const res = await fetch(`/api/team/members/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          jobTitle,
          roleId,
          teamIds: assignedTeamIds,
          mailboxPermissions,
          emailNotificationsEnabled,
          userOverrides: GRANULAR_OVERRIDE_DEFS.map((def) => ({
            permissionCode: def.code,
            isGranted:
              overridesMap[def.code] === true
                ? true
                : overridesMap[def.code] === false
                ? false
                : null,
          })),
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to update team member");
      }

      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error saving member");
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="relative flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="rounded-lg bg-blue-50 p-2 text-blue-600">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Edit Team Member & Permissions
              </h2>
              <p className="text-xs text-slate-500">{email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body Content */}
        <div className="overflow-y-auto px-6 py-4 space-y-6">
          {isLoading ? (
            <div className="flex h-64 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
              <span className="ml-2 text-sm text-slate-500">
                Loading team member details...
              </span>
            </div>
          ) : (
            <form id="edit-user-form" onSubmit={handleSave} className="space-y-6">
              {error && (
                <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* 1. Basic Details */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    className="block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 shadow-xs focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Job Title / Position
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Senior Support Engineer"
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    className="block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 shadow-xs focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* 2. Role Assignment */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-2">
                <label className="block text-xs font-semibold text-slate-800">
                  Organization Role
                </label>
                <select
                  value={roleId}
                  onChange={(e) => setRoleId(e.target.value)}
                  className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 shadow-xs focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                >
                  {rolesList.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} {r.slug === "admin" ? "(Full Administrator Bypass)" : ""}
                    </option>
                  ))}
                </select>
                {isAdminRole ? (
                  <p className="text-[11px] text-amber-700 font-medium">
                    ⚠️ Administrators automatically have unrestricted bypass access to ALL mailboxes, settings, and invitations.
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Defines the base permissions for this user across conversations and knowledge base.
                  </p>
                )}
              </div>

              {/* 3. Assign Support Teams */}
              {availableTeams.length > 0 && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-800">
                    Assign to Support Teams
                  </label>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {availableTeams.map((team) => {
                      const isAssigned = assignedTeamIds.includes(team.id);
                      return (
                        <button
                          key={team.id}
                          type="button"
                          onClick={() => toggleTeam(team.id)}
                          className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                            isAssigned
                              ? "border-blue-300 bg-blue-50/70 text-blue-900 font-semibold"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          <div
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              isAssigned
                                ? "border-blue-600 bg-blue-600 text-white"
                                : "border-slate-300 bg-white"
                            }`}
                          >
                            {isAssigned && <Check className="h-3 w-3" />}
                          </div>
                          <span className="truncate">{team.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 4. Permitted Mailboxes (Multiple Mailbox Assignment in One Place) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      Permitted Mailboxes & Inbox Access
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Select which Google Workspace mailboxes this agent can read, reply to, or manage.
                    </p>
                  </div>
                  {!isAdminRole && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleSelectAllMailboxes(true)}
                        className="text-[11px] font-medium text-blue-600 hover:underline cursor-pointer"
                      >
                        Grant All
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() => handleSelectAllMailboxes(false)}
                        className="text-[11px] font-medium text-slate-500 hover:underline cursor-pointer"
                      >
                        Clear All
                      </button>
                    </div>
                  )}
                </div>

                {mailboxPermissions.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-400">
                    No active Google Workspace mailboxes configured yet.
                  </p>
                ) : (
                  <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                    <table className="w-full text-left text-xs text-slate-700">
                      <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase font-semibold text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Mailbox</th>
                          <th className="px-3 py-2 text-center">Can View</th>
                          <th className="px-3 py-2 text-center">Can Reply</th>
                          <th className="px-3 py-2 text-center">Can Assign</th>
                          <th className="px-3 py-2 text-center">Can Manage</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {mailboxPermissions.map((mb) => (
                          <tr key={mb.mailboxId} className="hover:bg-slate-50/60">
                            <td className="px-3 py-2.5">
                              <div className="font-semibold text-slate-900">
                                {mb.name}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {mb.email}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={isAdminRole || mb.canView}
                                disabled={isAdminRole}
                                onChange={(e) =>
                                  updateMailboxPermission(
                                    mb.mailboxId,
                                    "canView",
                                    e.target.checked
                                  )
                                }
                                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={isAdminRole || mb.canReply}
                                disabled={isAdminRole}
                                onChange={(e) =>
                                  updateMailboxPermission(
                                    mb.mailboxId,
                                    "canReply",
                                    e.target.checked
                                  )
                                }
                                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={isAdminRole || mb.canAssign}
                                disabled={isAdminRole}
                                onChange={(e) =>
                                  updateMailboxPermission(
                                    mb.mailboxId,
                                    "canAssign",
                                    e.target.checked
                                  )
                                }
                                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <input
                                type="checkbox"
                                checked={isAdminRole || mb.canManageSettings}
                                disabled={isAdminRole}
                                onChange={(e) =>
                                  updateMailboxPermission(
                                    mb.mailboxId,
                                    "canManageSettings",
                                    e.target.checked
                                  )
                                }
                                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* 5. Granular User-Level Overrides (user_permissions) */}
              {!isAdminRole && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/40 p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <Shield className="h-4 w-4 text-purple-600" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      User-Level Permission Overrides (Granular)
                    </h4>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Override the base role for this specific user. <strong>Allow</strong> grants access regardless of role; <strong>Deny</strong> revokes access even if the role allows it.
                  </p>

                  <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                    {GRANULAR_OVERRIDE_DEFS.map((def) => {
                      const val = overridesMap[def.code] ?? null;
                      const roleAllows = roleDefaultPerms.has(def.code);
                      return (
                        <div
                          key={def.code}
                          className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                              <span>{def.label}</span>
                              <code className="rounded bg-slate-100 px-1 py-0.5 text-[10px] font-normal text-slate-500">
                                {def.code}
                              </code>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {def.description}
                            </p>
                          </div>

                          <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-medium shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setOverridesMap((prev) => ({
                                  ...prev,
                                  [def.code]: null,
                                }))
                              }
                              className={`rounded px-2 py-1 transition-colors cursor-pointer ${
                                val === null
                                  ? "bg-white text-slate-900 shadow-2xs font-semibold"
                                  : "text-slate-500 hover:text-slate-800"
                              }`}
                            >
                              Inherit ({roleAllows ? "Allow" : "Deny"})
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setOverridesMap((prev) => ({
                                  ...prev,
                                  [def.code]: true,
                                }))
                              }
                              className={`rounded px-2 py-1 transition-colors cursor-pointer ${
                                val === true
                                  ? "bg-emerald-600 text-white shadow-2xs font-semibold"
                                  : "text-slate-500 hover:text-emerald-700"
                              }`}
                            >
                              Allow
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setOverridesMap((prev) => ({
                                  ...prev,
                                  [def.code]: false,
                                }))
                              }
                              className={`rounded px-2 py-1 transition-colors cursor-pointer ${
                                val === false
                                  ? "bg-red-600 text-white shadow-2xs font-semibold"
                                  : "text-slate-500 hover:text-red-700"
                              }`}
                            >
                              Deny
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Email Notifications Control (Admin toggle - Off by default) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-center gap-2 mb-1">
                  <Mail className="h-4 w-4 text-blue-600" />
                  <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">
                    Email Notifications for Activity
                  </h4>
                </div>
                <p className="text-xs text-slate-500 mb-3">
                  Control whether this member receives outbound notification emails whenever new tickets arrive or customers reply.
                </p>
                <label className="flex items-start gap-3 cursor-pointer select-none rounded-lg border border-slate-200 bg-white p-3 hover:bg-slate-50 transition-colors">
                  <input
                    type="checkbox"
                    checked={emailNotificationsEnabled}
                    onChange={(e) => setEmailNotificationsEnabled(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-semibold text-slate-800">
                      Enable Email Notifications for this Agent
                    </span>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      <strong>Off by default.</strong> When disabled, the agent still receives real-time In-App Bell notifications without consuming Gmail quota or generating email loops.
                    </p>
                  </div>
                </label>
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleForceLogout}
              disabled={isForcingLogout || isLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 cursor-pointer"
              title="Immediately log out this user across all active browser tabs"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{isForcingLogout ? "Signing Out..." : "Force Sign Out"}</span>
            </button>
            {forceLogoutMsg && (
              <span className="text-[11px] font-medium text-emerald-700">
                {forceLogoutMsg}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="edit-user-form"
              disabled={isSaving || isLoading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Saving Changes...</span>
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Save Member Settings</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}


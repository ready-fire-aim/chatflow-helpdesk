"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  HelpCircle,
  Inbox,
  LogOut,
  Mail,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  User,
  Users,
  Workflow,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { TenantWorkspace } from "@/lib/tenant-context";
import { Badge } from "@/components/ui/badge";
import { getTimezoneLabel } from "@/lib/timezones";
import { useWorkspace } from "@/components/providers/workspace-provider";
import { useRealtimeStream } from "@/hooks/use-realtime";
import {
  NotificationPreferencesModal,
  type NotificationPreferencesData,
} from "./notification-preferences-modal";

export function TopNavbar() {
  const pathname = usePathname();
  const router = useRouter();
  const {
    currentUser: workspaceUser,
    organizations: liveOrgs,
    selectedTenant,
    setSelectedTenant,
    mailboxes: liveMailboxes,
    totalOpenCount,
  } = useWorkspace();

  const currentUser = workspaceUser || {
    name: "User",
    email: "",
    image: null as string | null,
    role: "Agent",
    roleSlug: "",
    isSuperAdmin: false,
    organizationName: "Workspace",
    organizationSlug: "",
    permissions: {} as Record<string, boolean>,
  };
  const [topSearchInput, setTopSearchInput] = React.useState("");
  const [openMenu, setOpenMenu] = React.useState<
    "tenant" | "mailbox" | "manage" | "profile" | "search" | "notifications" | null
  >(null);
  const [notificationsList, setNotificationsList] = React.useState<
    Array<{
      id: string;
      title: string;
      body?: string | null;
      actionUrl?: string | null;
      isRead: boolean;
      createdAt: string;
    }>
  >([]);
  const [unreadNotificationsCount, setUnreadNotificationsCount] =
    React.useState(0);
  const [quietHoursEnabled, setQuietHoursEnabled] = React.useState(false);
  const [quietHoursStart, setQuietHoursStart] = React.useState("22:00");
  const [quietHoursEnd, setQuietHoursEnd] = React.useState("08:00");
  const [notificationPrefs, setNotificationPrefs] =
    React.useState<NotificationPreferencesData | null>(null);
  const [showNotificationPrefsModal, setShowNotificationPrefsModal] =
    React.useState(false);

  const loadNotifications = React.useCallback(() => {
    fetch("/api/notifications")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.notifications)) {
          setNotificationsList(data.notifications);
          setUnreadNotificationsCount(Number(data.unreadCount || 0));
          if (data.preferences) {
            setQuietHoursEnabled(Boolean(data.preferences.quietHoursEnabled));
            setQuietHoursStart(data.preferences.quietHoursStart || "22:00");
            setQuietHoursEnd(data.preferences.quietHoursEnd || "08:00");
            setNotificationPrefs(data.preferences);
          }
        }
      })
      .catch(() => {});
  }, []);

  const handleMarkAllNotificationsRead = async () => {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "mark_all_read" }),
    }).catch(() => {});
    loadNotifications();
  };

  const handleToggleQuietHours = async () => {
    const next = !quietHoursEnabled;
    setQuietHoursEnabled(next);
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "update_preferences",
        quietHoursEnabled: next,
        quietHoursStart,
        quietHoursEnd,
      }),
    }).catch(() => {});
  };

  React.useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  // Live-refresh notification bell count & dropdown whenever a new notification is created
  useRealtimeStream((event) => {
    if (event.eventType === "notification.created") {
      const raw = event as unknown as Record<string, unknown>;
      const targetUserId = String(
        raw.recipientUserId || event.data?.recipientUserId || ""
      );
      if (!targetUserId || !workspaceUser?.id || targetUserId === workspaceUser.id) {
        loadNotifications();
      }
    }
  });

  const handleSwitchTenant = async (tenant: TenantWorkspace) => {
    setSelectedTenant(tenant);
    setOpenMenu(null);
    await fetch("/api/organizations/switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId: tenant.id }),
    }).catch(() => {});
    window.location.reload();
  };

  const userInitials = React.useMemo(() => {
    const parts = currentUser.name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
    }
    return currentUser.name.slice(0, 2).toUpperCase() || "AR";
  }, [currentUser.name]);

  // Close dropdowns on outside click
  React.useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest("[data-navbar-dropdown]")) {
        setOpenMenu(null);
      }
    };
    window.addEventListener("click", handleClick);
    return () => window.removeEventListener("click", handleClick);
  }, []);

  return (
    <header className="sticky top-0 z-40 flex h-12 w-full items-center justify-between bg-[#1d2b44] px-4 text-white shadow-xs select-none">
      {/* Left Navigation: Brand + Mailbox Dropdown + Manage Dropdown + Docs + Reports + Customers */}
      <div className="flex items-center gap-1">
        <Link
          href="/inbox"
          className="mr-2 flex items-center rounded px-1.5 py-0.5 hover:bg-white/10"
        >
          <img
            src="/images/helpdesk-logo-dark.png"
            alt="HelpDesk"
            width={120}
            height={80}
            className="h-8 w-[112px] object-cover object-center"
          />
        </Link>

        {/* Mailbox Dropdown (Matches FreeScout "Mailbox" & Help Scout "Inbox" menu) */}
        <div className="relative" data-navbar-dropdown>
          <button
            type="button"
            onClick={() =>
              setOpenMenu(openMenu === "mailbox" ? null : "mailbox")
            }
            className={cn(
              "flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
              pathname.startsWith("/inbox")
                ? "bg-white/15 text-white font-semibold"
                : "text-slate-200 hover:bg-white/10 hover:text-white"
            )}
          >
            <span>Inbox</span>
            <ChevronDown className="h-3.5 w-3.5 opacity-75" />
          </button>

          {openMenu === "mailbox" && (
            <div className="absolute left-0 mt-1.5 w-72 rounded-lg border border-slate-200 bg-white p-1.5 text-slate-800 shadow-xl">
              <div className="flex items-center justify-between px-2.5 py-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Mailboxes ({selectedTenant.name})
                </span>
                <Link
                  href="/settings"
                  onClick={() => setOpenMenu(null)}
                  className="text-[11px] font-medium text-blue-600 hover:underline"
                >
                  Settings
                </Link>
              </div>
              <Link
                href="/inbox?mailbox=all"
                onClick={() => setOpenMenu(null)}
                className="flex items-center justify-between rounded-md px-2.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100"
              >
                <span className="flex items-center gap-2">
                  <Inbox className="h-3.5 w-3.5 text-blue-600" />
                  <span>All Mailboxes</span>
                </span>
                <Badge variant="secondary">{totalOpenCount} open</Badge>
              </Link>
              <div className="my-1 border-t border-slate-100" />
              {liveMailboxes.map((mb) => (
                <Link
                  key={mb.id}
                  href={`/inbox?mailbox=${mb.id}`}
                  onClick={() => setOpenMenu(null)}
                  className="flex items-center justify-between rounded-md px-2.5 py-2 text-xs hover:bg-slate-100"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium text-slate-900">
                      <span
                        className={cn(
                          "h-2 w-2 rounded-full",
                          mb.status === "connected"
                            ? "bg-emerald-500"
                            : "bg-amber-500"
                        )}
                      />
                      <span className="truncate">{mb.name}</span>
                    </div>
                    <div className="truncate text-[11px] text-slate-400 pl-3.5">
                      {mb.email}
                    </div>
                  </div>
                  {mb.unassignedCount > 0 && (
                    <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                      {mb.unassignedCount}
                    </span>
                  )}
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Knowledge Base / Docs (read-only for agents unless kb.edit/kb.publish granted) */}
        <Link
          href="/knowledge-base"
          className={cn(
            "rounded px-3 py-1.5 text-xs font-medium transition-colors",
            pathname.startsWith("/knowledge-base")
              ? "bg-white/15 text-white font-semibold"
              : "text-slate-200 hover:bg-white/10 hover:text-white"
          )}
        >
          Knowledge Base
        </Link>

        {/* Reports (Strictly hidden unless reports.view permission is granted) */}
        {(currentUser.role.toLowerCase().includes("admin") ||
          currentUser.roleSlug === "admin" ||
          Boolean(currentUser.permissions?.["reports.view"])) && (
          <Link
            href="/reports"
            className={cn(
              "rounded px-3 py-1.5 text-xs font-medium transition-colors",
              pathname.startsWith("/reports")
                ? "bg-white/15 text-white font-semibold"
                : "text-slate-200 hover:bg-white/10 hover:text-white"
            )}
          >
            Reports
          </Link>
        )}

        {/* Customers */}
        <Link
          href="/customers"
          className={cn(
            "rounded px-3 py-1.5 text-xs font-medium transition-colors",
            pathname.startsWith("/customers")
              ? "bg-white/15 text-white font-semibold"
              : "text-slate-200 hover:bg-white/10 hover:text-white"
          )}
        >
          Customers
        </Link>

        {/* Manage Dropdown (Permission-Driven: Admins or any user with granular manage permissions) */}
        {(() => {
          const perms = currentUser.permissions || {};
          const isAdmin =
            currentUser.role.toLowerCase().includes("admin") ||
            currentUser.roleSlug === "admin";
          const canMailboxes = isAdmin || Boolean(perms["mailboxes.manage"]);
          const canWorkflows = isAdmin || Boolean(perms["workflows.manage"]);
          const canSla = isAdmin || Boolean(perms["sla.manage"]);
          const canTeam = isAdmin || Boolean(perms["team.manage"]);

          if (!canMailboxes && !canWorkflows && !canSla && !canTeam) {
            return null;
          }

          return (
            <div className="relative" data-navbar-dropdown>
              <button
                type="button"
                onClick={() =>
                  setOpenMenu(openMenu === "manage" ? null : "manage")
                }
                className={cn(
                  "flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                  pathname.startsWith("/workflows") ||
                    pathname.startsWith("/sla") ||
                    pathname.startsWith("/settings")
                    ? "bg-white/15 text-white font-semibold"
                    : "text-slate-200 hover:bg-white/10 hover:text-white"
                )}
              >
                <span>Manage</span>
                <ChevronDown className="h-3.5 w-3.5 opacity-75" />
              </button>

              {openMenu === "manage" && (
                <div className="absolute left-0 mt-1.5 w-60 rounded-lg border border-slate-200 bg-white p-1.5 text-slate-800 shadow-xl">
                  {canMailboxes && (
                    <Link
                      href="/settings?tab=mailboxes"
                      onClick={() => setOpenMenu(null)}
                      className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Mail className="h-4 w-4 text-blue-600" />
                      <span>Mailboxes & Google Workspace</span>
                    </Link>
                  )}
                  {canWorkflows && (
                    <Link
                      href="/workflows"
                      onClick={() => setOpenMenu(null)}
                      className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Workflow className="h-4 w-4 text-purple-600" />
                      <span>Automation Workflows</span>
                    </Link>
                  )}
                  {canSla && (
                    <Link
                      href="/sla"
                      onClick={() => setOpenMenu(null)}
                      className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Clock className="h-4 w-4 text-amber-600" />
                      <span>SLA Policies & Hours</span>
                    </Link>
                  )}
                  {canTeam && (
                    <Link
                      href="/settings?tab=team"
                      onClick={() => setOpenMenu(null)}
                      className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Users className="h-4 w-4 text-emerald-600" />
                      <span>Teams, Agents & RBAC</span>
                    </Link>
                  )}
                  <div className="my-1 border-t border-slate-100" />
                  <Link
                    href={`/help/${selectedTenant.slug}`}
                    target="_blank"
                    onClick={() => setOpenMenu(null)}
                    className="flex items-center justify-between rounded-md px-2.5 py-2 text-xs font-medium text-blue-600 hover:bg-blue-50"
                  >
                    <span className="flex items-center gap-2">
                      <BookOpen className="h-4 w-4" />
                      <span>Public Help Center</span>
                    </span>
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* Right Navigation: Tenant Pill + Search Icon + Bell + Profile Avatar Icon Dropdown */}
      <div className="flex items-center gap-1.5" data-navbar-dropdown>
        {/* Compact Multi-Tenant Organization Selector */}
        {(() => {
          const isOrgAdmin = currentUser.role.toLowerCase().includes("admin");
          const canSwitchOrg = isOrgAdmin || liveOrgs.length > 1;

          if (!canSwitchOrg) {
            return (
              <div
                className="flex items-center gap-1.5 rounded border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-medium text-slate-100"
                title="Active Workspace"
              >
                <Building2 className="h-3.5 w-3.5 text-blue-300" />
                <span className="max-w-[130px] truncate">
                  {currentUser.organizationName || selectedTenant.name}
                </span>
              </div>
            );
          }

          return (
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenMenu(openMenu === "tenant" ? null : "tenant")
                }
                className="flex items-center gap-1.5 rounded border border-white/15 bg-white/10 px-2.5 py-1 text-xs font-medium text-slate-100 hover:bg-white/15 cursor-pointer"
                title="Switch Organization Workspace"
              >
                <Building2 className="h-3.5 w-3.5 text-blue-300" />
                <span className="max-w-[130px] truncate">
                  {currentUser.organizationName || selectedTenant.name}
                </span>
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>

              {openMenu === "tenant" && (
                <div className="absolute right-0 mt-1.5 w-64 rounded-lg border border-slate-200 bg-white p-1.5 text-slate-800 shadow-xl">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {isOrgAdmin ? "Workspaces in PostgreSQL" : "Your Workspaces"}
                  </div>
                  {liveOrgs.map((tenant) => (
                    <button
                      key={tenant.id}
                      type="button"
                      onClick={() => handleSwitchTenant(tenant)}
                      className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs hover:bg-slate-100 cursor-pointer"
                    >
                      <div>
                        <div className="font-semibold text-slate-900">
                          {tenant.name}
                        </div>
                        {isOrgAdmin && tenant.maxAgents !== undefined && (
                          <div className="text-[11px] text-slate-500">
                            {tenant.activeAgentsCount}/{tenant.maxAgents} Agents ·{" "}
                            {tenant.connectedMailboxesCount} Mailboxes
                          </div>
                        )}
                      </div>
                      {(selectedTenant.id === tenant.id ||
                        currentUser.organizationName === tenant.name) && (
                        <Check className="h-4 w-4 text-blue-600" />
                      )}
                    </button>
                  ))}
                  {isOrgAdmin && (
                    <div className="mt-1 border-t border-slate-100 pt-1">
                      <Link
                        href="/settings?tab=tenants"
                        onClick={() => setOpenMenu(null)}
                        className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-blue-600 hover:bg-blue-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Manage Organizations
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {/* Global Search Icon (Navigates directly to dedicated Help Scout-style /search page) */}
        <Link
          href="/search"
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded transition-colors",
            pathname.startsWith("/search")
              ? "bg-white/20 text-white"
              : "text-slate-200 hover:bg-white/10 hover:text-white"
          )}
          title="Search conversations, bodies & filters (/)"
        >
          <Search className="h-4 w-4" />
        </Link>

        {/* Notifications Bell with Live Popover */}
        <div className="relative" data-navbar-dropdown>
          <button
            type="button"
            onClick={() =>
              setOpenMenu(
                openMenu === "notifications" ? null : "notifications"
              )
            }
            className="relative flex h-8 w-8 items-center justify-center rounded text-slate-200 hover:bg-white/10 hover:text-white cursor-pointer"
            title="Notifications"
          >
            <Bell className="h-4 w-4" />
            {unreadNotificationsCount > 0 && (
              <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-400 ring-2 ring-[#1d2b44]" />
            )}
          </button>

          {openMenu === "notifications" && (
            <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-2 text-slate-800 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-100 px-2.5 py-2">
                <div className="text-xs font-bold text-slate-900">
                  Notifications ({unreadNotificationsCount} unread)
                </div>
                {unreadNotificationsCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllNotificationsRead}
                    className="text-[11px] font-medium text-blue-600 hover:underline cursor-pointer"
                  >
                    Mark all read
                  </button>
                )}
              </div>

              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 my-1">
                {notificationsList.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-400">
                    All caught up! No notifications yet.
                  </div>
                ) : (
                  notificationsList.map((n) => (
                    <Link
                      key={n.id}
                      href={n.actionUrl || "/inbox"}
                      onClick={() => {
                        fetch("/api/notifications", {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            action: "mark_read",
                            notificationId: n.id,
                          }),
                        }).catch(() => {});
                        setOpenMenu(null);
                      }}
                      className={cn(
                        "block rounded-md px-2.5 py-2 text-xs hover:bg-slate-50",
                        !n.isRead && "bg-blue-50/50"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 truncate">
                          {n.title}
                        </span>
                        {!n.isRead && (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-blue-600" />
                        )}
                      </div>
                      {n.body && (
                        <p className="mt-0.5 truncate text-[11px] text-slate-500">
                          {n.body}
                        </p>
                      )}
                    </Link>
                  ))
                )}
              </div>

              <div className="border-t border-slate-100 px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-600 font-medium">
                  Quiet Hours ({quietHoursStart} – {quietHoursEnd})
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      setShowNotificationPrefsModal(true);
                    }}
                    className="rounded px-1.5 py-0.5 text-blue-600 hover:bg-blue-50 font-medium cursor-pointer"
                  >
                    Preferences
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleQuietHours}
                    className={cn(
                      "rounded px-2 py-0.5 font-semibold cursor-pointer",
                      quietHoursEnabled
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-100 text-slate-600"
                    )}
                  >
                    {quietHoursEnabled ? "Active" : "Off"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Settings Shortcut Gear (Help Scout style) */}
        <Link
          href="/settings"
          className="flex h-8 w-8 items-center justify-center rounded text-slate-200 hover:bg-white/10 hover:text-white"
          title="Administration Settings"
        >
          <Settings className="h-4 w-4" />
        </Link>

        {/* Logged-In Agent Profile Icon with Popover Details (Matches Help Scout & FreeScout top-right avatar) */}
        <div className="relative" data-navbar-dropdown>
          <button
            type="button"
            onClick={() =>
              setOpenMenu(openMenu === "profile" ? null : "profile")
            }
            className="flex items-center gap-1.5 rounded-full p-0.5 hover:ring-2 hover:ring-white/30 transition-all cursor-pointer"
            title="Account & Profile Details"
          >
            <div className="relative flex h-7 w-7 items-center justify-center rounded-full bg-amber-400 text-xs font-bold text-slate-950">
              {currentUser.image ? (
                <img
                  src={currentUser.image}
                  alt={currentUser.name}
                  className="h-7 w-7 rounded-full object-cover"
                />
              ) : (
                userInitials
              )}
              <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#1d2b44] bg-emerald-500" />
            </div>
          </button>

          {openMenu === "profile" && (
            <div className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-2 text-slate-800 shadow-2xl">
              {/* Profile Details Header */}
              <div className="flex items-start gap-3 rounded-lg bg-slate-50 p-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-400 text-sm font-bold text-slate-950 overflow-hidden">
                  {currentUser.image ? (
                    <img
                      src={currentUser.image}
                      alt={currentUser.name}
                      className="h-10 w-10 rounded-full object-cover"
                    />
                  ) : (
                    userInitials
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold text-slate-900">
                    {currentUser.name}
                  </div>
                  <div className="truncate text-xs text-slate-500">
                    {currentUser.email}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    <span className="inline-flex items-center gap-1 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                      <ShieldCheck className="h-2.5 w-2.5" />
                      {currentUser.role}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                      Online
                    </span>
                  </div>
                </div>
              </div>

              {/* Active Workspace & Role Details */}
              <div className="my-1.5 px-2.5 py-1.5 text-[11px] text-slate-500 space-y-1 border-b border-slate-100">
                <div className="flex justify-between">
                  <span>Active Organization:</span>
                  <strong className="text-slate-800">
                    {currentUser.organizationName || selectedTenant.name}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>Permitted Mailboxes:</span>
                  <strong className="text-slate-800">
                    All ({liveMailboxes.length} Connected)
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>Timezone:</span>
                  <strong className="text-slate-800 text-right truncate max-w-[160px]" title={getTimezoneLabel(selectedTenant.defaultTimezone)}>
                    {getTimezoneLabel(selectedTenant.defaultTimezone)}
                  </strong>
                </div>
              </div>

              {/* Profile Menu Links */}
              <div className="space-y-0.5">
                <Link
                  href="/settings?tab=profile"
                  onClick={() => setOpenMenu(null)}
                  className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <User className="h-3.5 w-3.5 text-slate-400" />
                  <span>My Profile & Signatures</span>
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    setShowNotificationPrefsModal(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Bell className="h-3.5 w-3.5 text-slate-400" />
                  <span>Notification Preferences & Quiet Hours</span>
                </button>
                <Link
                  href={`/help/${selectedTenant.slug}`}
                  target="_blank"
                  onClick={() => setOpenMenu(null)}
                  className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <HelpCircle className="h-3.5 w-3.5 text-slate-400" />
                  <span>Help Center & Documentation</span>
                </Link>
              </div>

              <div className="mt-1 border-t border-slate-100 pt-1">
                <Link
                  href="/login"
                  onClick={() => {
                    fetch("/api/auth/me", { method: "DELETE" }).catch(() => { });
                    setOpenMenu(null);
                  }}
                  className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign Out</span>
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>

      <NotificationPreferencesModal
        open={showNotificationPrefsModal}
        timezoneLabel={getTimezoneLabel(selectedTenant.defaultTimezone)}
        initialPreferences={notificationPrefs}
        onClose={() => setShowNotificationPrefsModal(false)}
        onSaved={(saved) => {
          setNotificationPrefs(saved);
          setQuietHoursEnabled(saved.quietHoursEnabled);
          setQuietHoursStart(saved.quietHoursStart);
          setQuietHoursEnd(saved.quietHoursEnd);
        }}
      />
    </header>
  );
}

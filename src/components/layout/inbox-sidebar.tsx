"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  Clock,
  FileEdit,
  Flame,
  Flag,
  Inbox,
  Mail,
  Plus,
  Send,
  ShieldAlert,
  Star,
  Tag,
  Trash2,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/components/providers/workspace-provider";
import { ConnectMailboxModal } from "@/components/mailboxes/connect-modal";

interface SavedViewItem {
  id: string;
  name: string;
  filters: {
    statuses?: string[];
    priorities?: string[];
    mailboxIds?: string[];
  };
}

interface TagItem {
  id: string;
  name: string;
  color: string;
}

const FOLDER_ITEMS = [
  { id: "unassigned", countKey: "unassigned", label: "Unassigned", icon: Inbox, highlight: true },
  { id: "mine", countKey: "mine", label: "Mine", icon: UserCheck, highlight: true },
  { id: "starred", countKey: "starred", label: "Starred", icon: Star, highlight: false },
  { id: "drafts", countKey: "drafts", label: "Drafts", icon: FileEdit, highlight: false },
  { id: "needs-attention", countKey: "needsAttention", label: "Needs Attention", icon: AlertCircle, highlight: true, danger: true },
  { id: "sla-at-risk", countKey: "slaAtRisk", label: "SLA At Risk", icon: AlertTriangle, highlight: false, warning: true },
  { id: "sla-breached", countKey: "slaBreached", label: "SLA Breached", icon: Flame, highlight: false, danger: true },
  { id: "assigned", countKey: "assigned", label: "Assigned", icon: Users, highlight: false },
  { id: "sent", countKey: "sent", label: "Sent", icon: Send, highlight: false },
  { id: "open", countKey: "open", label: "Open", icon: Flag, highlight: false },
  { id: "pending", countKey: "pending", label: "Pending", icon: Clock, highlight: false },
  { id: "closed", countKey: "closed", label: "Closed", icon: CheckCircle2, highlight: false },
  { id: "spam", countKey: "spam", label: "Spam", icon: ShieldAlert, highlight: false },
  { id: "deleted", countKey: "deleted", label: "Deleted", icon: Trash2, highlight: false },
];

export function InboxSidebar() {
  const searchParams = useSearchParams();
  const activeFolder = searchParams.get("folder") ?? "unassigned";
  const activeMailbox = searchParams.get("mailbox") ?? "all";
  const activeTag = searchParams.get("tag") ?? "";
  const activeViewId = searchParams.get("viewId") ?? "";

  const {
    mailboxes: mailboxesList,
    folderCounts,
    setActiveMailboxScope,
    refreshAll,
  } = useWorkspace();

  const [showConnectMailboxModal, setShowConnectMailboxModal] = React.useState(false);
  const [savedViewsList, setSavedViewsList] = React.useState<SavedViewItem[]>([]);
  const [tagsList, setTagsList] = React.useState<TagItem[]>([]);
  const [showNewViewForm, setShowNewViewForm] = React.useState(false);
  const [newViewName, setNewViewName] = React.useState("");
  const [newViewPriority, setNewViewPriority] = React.useState("urgent");

  React.useEffect(() => {
    setActiveMailboxScope(activeMailbox);
  }, [activeMailbox, setActiveMailboxScope]);

  const loadViewsAndTags = React.useCallback(() => {
    fetch("/api/saved-views")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.savedViews)) {
          setSavedViewsList(data.savedViews);
        }
      })
      .catch(() => {});

    fetch("/api/tags")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.tags)) {
          setTagsList(data.tags);
        }
      })
      .catch(() => {});
  }, []);

  const handleCreateSavedView = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newViewName.trim()) return;
    try {
      const res = await fetch("/api/saved-views", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newViewName.trim(),
          statuses: ["open", "pending"],
          priorities: [newViewPriority],
        }),
      });
      if (res.ok) {
        setNewViewName("");
        setShowNewViewForm(false);
        loadViewsAndTags();
      }
    } catch {
      // ignore
    }
  };

  const handleDeleteSavedView = async (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    await fetch(`/api/saved-views?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    }).catch(() => {});
    loadViewsAndTags();
  };

  React.useEffect(() => {
    loadViewsAndTags();
  }, [loadViewsAndTags]);

  React.useEffect(() => {
    const onRefresh = () => {
      loadViewsAndTags();
    };
    window.addEventListener("inbox:refresh-counts", onRefresh);
    return () => window.removeEventListener("inbox:refresh-counts", onRefresh);
  }, [loadViewsAndTags]);

  const currentMailboxObj = mailboxesList.find((m) => m.id === activeMailbox);

  const folderItems = React.useMemo(() => {
    return FOLDER_ITEMS.filter((item) => {
      if (item.id === "sla-at-risk" || item.id === "sla-breached") {
        return Boolean(folderCounts?.hasActiveSlaPolicies);
      }
      return true;
    });
  }, [folderCounts?.hasActiveSlaPolicies]);

  return (
    <aside className="flex h-full w-52 shrink-0 flex-col border-r border-slate-200 bg-[#f6f8fa] select-none">
      {/* Mailbox Header (Matches FreeScout / Help Scout left sidebar header) */}
      <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-3.5">
        <div className="min-w-0">
          <div className="truncate text-sm font-bold text-slate-800">
            {currentMailboxObj ? currentMailboxObj.name : "All Mailboxes"}
          </div>
          <div className="truncate text-[11px] text-slate-400">
            {currentMailboxObj
              ? currentMailboxObj.email
              : `${mailboxesList.length} connected mailbox${
                  mailboxesList.length === 1 ? "" : "es"
                }`}
          </div>
        </div>
        <Link
          href="/inbox?compose=new"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white shadow-2xs hover:bg-blue-700 transition-colors"
          title="New Conversation"
        >
          <Plus className="h-4 w-4" />
        </Link>
      </div>

      {/* Folder List */}
      <div className="flex-1 overflow-y-auto px-2 py-2.5 space-y-5">
        <ul className="space-y-0.5">
          {folderItems.map((item) => {
            const Icon = item.icon;
            const isSelected =
              !activeTag && !activeViewId && activeFolder === item.id;
            return (
              <li key={item.id}>
                <Link
                  href={`/inbox?folder=${item.id}${
                    activeMailbox !== "all" ? `&mailbox=${activeMailbox}` : ""
                  }`}
                  className={cn(
                    "flex items-center justify-between rounded-md px-3 py-1.5 text-xs transition-colors",
                    isSelected
                      ? "bg-[#e3ecf8] text-[#1d4ed8] font-semibold"
                      : item.danger
                        ? "text-red-600 font-medium hover:bg-red-50/70"
                        : item.warning
                          ? "text-amber-700 font-medium hover:bg-amber-50/70"
                          : "text-slate-600 hover:bg-slate-200/60 hover:text-slate-900"
                  )}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon
                      className={cn(
                        "h-3.5 w-3.5 shrink-0",
                        isSelected
                          ? "text-[#1d4ed8]"
                          : item.danger
                            ? "text-red-500"
                            : item.warning
                              ? "text-amber-500"
                              : "text-slate-400"
                      )}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {(Number(folderCounts[item.countKey]) || 0) > 0 && (
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.2 text-[11px]",
                        item.danger
                          ? "bg-red-500 text-white font-bold text-[10px]"
                          : item.warning
                            ? "bg-amber-500 text-white font-bold text-[10px]"
                            : isSelected
                              ? "font-bold text-[#1d4ed8]"
                              : item.highlight
                                ? "font-semibold text-slate-700"
                                : "text-slate-400"
                      )}
                    >
                      {Number(folderCounts[item.countKey])}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>

        {/* Mailboxes Quick Filter */}
        <div>
          <div className="flex items-center justify-between px-3 pb-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Mailboxes
            </span>
            <button
              type="button"
              onClick={() => setShowConnectMailboxModal(true)}
              className="text-[10px] font-medium text-blue-600 hover:underline cursor-pointer"
            >
              + Connect
            </button>
          </div>
          <ul className="space-y-0.5">
            <li>
              <Link
                href={`/inbox?folder=${activeFolder}&mailbox=all`}
                className={cn(
                  "flex items-center justify-between rounded-md px-3 py-1.5 text-xs",
                  activeMailbox === "all"
                    ? "bg-slate-200/80 font-semibold text-slate-900"
                    : "text-slate-600 hover:bg-slate-200/50"
                )}
              >
                <span className="flex items-center gap-2 truncate">
                  <Mail className="h-3.5 w-3.5 text-slate-400" />
                  <span>All Mailboxes</span>
                </span>
                {(folderCounts.open || 0) > 0 && (
                  <span className="text-[11px] text-slate-400">
                    {folderCounts.open}
                  </span>
                )}
              </Link>
            </li>
            {mailboxesList.map((mb) => (
              <li key={mb.id}>
                <Link
                  href={`/inbox?folder=${activeFolder}&mailbox=${mb.id}`}
                  className={cn(
                    "flex items-center justify-between rounded-md px-3 py-1.5 text-xs",
                    activeMailbox === mb.id
                      ? "bg-slate-200/80 font-semibold text-slate-900"
                      : "text-slate-600 hover:bg-slate-200/50"
                  )}
                >
                  <span className="flex items-center gap-2 truncate">
                    <span
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        mb.status === "connected"
                          ? "bg-emerald-500"
                          : "bg-amber-500"
                      )}
                    />
                    <span className="truncate">{mb.name}</span>
                  </span>
                  {mb.unassignedCount > 0 && (
                    <span className="text-[11px] text-slate-400">
                      {mb.unassignedCount}
                    </span>
                  )}
                </Link>
                {mb.syncProgress && mb.syncProgress.phase !== "idle" && (
                  <div className="mx-3 mt-1 mb-1.5 rounded bg-blue-50/80 px-2 py-1 border border-blue-100">
                    <div className="flex items-center justify-between text-[10px] font-medium text-blue-700">
                      <span className="truncate">
                        {mb.syncProgress.phase === "discovering"
                          ? "Scanning IDs…"
                          : mb.syncProgress.phase === "rate_limited_wait"
                          ? "Quota cooldown…"
                          : mb.syncProgress.phase === "reconciling"
                          ? "Reconciling…"
                          : `Syncing ${mb.syncProgress.percentage}%`}
                      </span>
                      {mb.syncProgress.totalMessages > 0 && (
                        <span className="shrink-0 tabular-nums text-blue-600">
                          {mb.syncProgress.remainingMessages.toLocaleString()} left
                        </span>
                      )}
                    </div>
                    <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-blue-200/70">
                      <div
                        className={cn(
                          "h-full rounded-full transition-all duration-300",
                          mb.syncProgress.phase === "rate_limited_wait"
                            ? "bg-amber-500"
                            : "bg-blue-600"
                        )}
                        style={{
                          width: `${Math.max(
                            mb.syncProgress.phase === "discovering" ? 10 : 4,
                            mb.syncProgress.percentage
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>

        {/* Custom Saved Views (saved_inbox_views) */}
        <div>
          <div className="flex items-center justify-between px-3 pb-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Custom Views
            </span>
            <button
              type="button"
              onClick={() => setShowNewViewForm((p) => !p)}
              className="text-[10px] font-medium text-blue-600 hover:underline cursor-pointer"
            >
              {showNewViewForm ? "Cancel" : "+ Save View"}
            </button>
          </div>

          {showNewViewForm && (
            <form
              onSubmit={handleCreateSavedView}
              className="mx-2 mb-2 rounded-md border border-slate-200 bg-white p-2 space-y-1.5"
            >
              <input
                type="text"
                value={newViewName}
                onChange={(e) => setNewViewName(e.target.value)}
                placeholder="View name..."
                className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-800 focus:border-blue-500 focus:outline-none"
                required
              />
              <select
                value={newViewPriority}
                onChange={(e) => setNewViewPriority(e.target.value)}
                className="w-full rounded border border-slate-200 px-1.5 py-1 text-[11px] text-slate-700"
              >
                <option value="urgent">Priority: Urgent</option>
                <option value="high">Priority: High</option>
                <option value="normal">Priority: Normal</option>
                <option value="low">Priority: Low</option>
              </select>
              <button
                type="submit"
                className="w-full rounded bg-blue-600 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 cursor-pointer"
              >
                Create View
              </button>
            </form>
          )}

          <ul className="space-y-0.5">
            {savedViewsList.map((view) => {
              const isSelected = activeViewId === view.id;
              return (
                <li key={view.id} className="group flex items-center">
                  <Link
                    href={`/inbox?viewId=${encodeURIComponent(view.id)}${
                      activeMailbox !== "all" ? `&mailbox=${activeMailbox}` : ""
                    }`}
                    className={cn(
                      "flex flex-1 items-center justify-between rounded-md px-3 py-1.5 text-xs truncate",
                      isSelected
                        ? "bg-[#e3ecf8] text-[#1d4ed8] font-semibold"
                        : "text-slate-600 hover:bg-slate-200/50"
                    )}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Bookmark
                        className={cn(
                          "h-3.5 w-3.5 shrink-0",
                          isSelected ? "text-[#1d4ed8]" : "text-slate-400"
                        )}
                      />
                      <span className="truncate">{view.name}</span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteSavedView(view.id, e)}
                      className="hidden group-hover:inline-flex rounded p-0.5 text-slate-400 hover:text-red-600"
                      title="Delete custom view"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Conversation Tags Filter */}
        <div>
          <div className="flex items-center justify-between px-3 pb-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Tags
            </span>
            <Link
              href="/settings?tab=saved-replies"
              className="text-[10px] font-medium text-blue-600 hover:underline"
            >
              Manage
            </Link>
          </div>
          <ul className="space-y-0.5">
            {tagsList.map((tag) => {
              const isSelected = activeTag === tag.name;
              return (
                <li key={tag.id}>
                  <Link
                    href={`/inbox?tag=${encodeURIComponent(tag.name)}${
                      activeMailbox !== "all" ? `&mailbox=${activeMailbox}` : ""
                    }`}
                    className={cn(
                      "flex items-center justify-between rounded-md px-3 py-1.5 text-xs",
                      isSelected
                        ? "bg-[#e3ecf8] text-[#1d4ed8] font-semibold"
                        : "text-slate-600 hover:bg-slate-200/50"
                    )}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: tag.color || "#3b82f6" }}
                      />
                      <span className="truncate">#{tag.name}</span>
                    </span>
                    <Tag className="h-3 w-3 text-slate-300 shrink-0" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      <ConnectMailboxModal
        isOpen={showConnectMailboxModal}
        onClose={() => setShowConnectMailboxModal(false)}
        onCreated={() => {
          refreshAll();
        }}
      />
    </aside>
  );
}

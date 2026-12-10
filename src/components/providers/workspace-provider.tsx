"use client";

import * as React from "react";
import type { TenantWorkspace } from "@/lib/tenant-context";
import type { MailboxSyncProgress } from "@/db/schema/gmail";
import { useRealtimeStream } from "@/hooks/use-realtime";
import { clearAllClientCache, invalidateCached } from "@/lib/client-cache";

export interface WorkspaceUser {
  id: string;
  userId: string;
  name: string;
  email: string;
  image?: string | null;
  role: string;
  roleSlug?: string;
  isSuperAdmin?: boolean;
  organizationName: string;
  organizationSlug: string;
  sessionTimeoutMinutes?: number;
  idleTimeoutMinutes?: number;
  permissions?: Record<string, boolean>;
}

export interface WorkspaceMailbox {
  id: string;
  name: string;
  email: string;
  status: string;
  syncStatus?: string;
  syncProgress?: MailboxSyncProgress | null;
  unassignedCount: number;
}

export interface FolderCountsMap {
  unassigned: number;
  mine: number;
  starred: number;
  drafts: number;
  needsAttention: number;
  assigned: number;
  sent: number;
  open: number;
  pending: number;
  closed: number;
  spam: number;
  deleted: number;
  slaAtRisk?: number;
  slaBreached?: number;
  hasActiveSlaPolicies?: boolean;
  [key: string]: number | boolean | undefined;
}

const EMPTY_COUNTS: FolderCountsMap = {
  unassigned: 0,
  mine: 0,
  starred: 0,
  drafts: 0,
  needsAttention: 0,
  assigned: 0,
  sent: 0,
  open: 0,
  pending: 0,
  closed: 0,
  spam: 0,
  deleted: 0,
  slaAtRisk: 0,
  slaBreached: 0,
  hasActiveSlaPolicies: false,
};

const EMPTY_TENANT: TenantWorkspace = {
  id: "",
  name: "Workspace",
  slug: "workspace",
  planTier: "pro",
  maxAgents: 10,
  activeAgentsCount: 0,
  maxMailboxes: 10,
  connectedMailboxesCount: 0,
  defaultTimezone: "UTC",
};

interface WorkspaceContextValue {
  currentUser: WorkspaceUser | null;
  organizations: TenantWorkspace[];
  selectedTenant: TenantWorkspace;
  setSelectedTenant: React.Dispatch<React.SetStateAction<TenantWorkspace>>;
  mailboxes: WorkspaceMailbox[];
  folderCounts: FolderCountsMap;
  totalOpenCount: number;
  activeMailboxScope: string;
  setActiveMailboxScope: (mailboxId: string) => void;
  refreshCounts: (mailboxId?: string) => void;
  refreshMailboxes: () => void;
  refreshAll: () => void;
}

const WorkspaceContext = React.createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = React.useState<WorkspaceUser | null>(null);
  const [organizations, setOrganizations] = React.useState<TenantWorkspace[]>([]);
  const [selectedTenant, setSelectedTenant] =
    React.useState<TenantWorkspace>(EMPTY_TENANT);
  const [mailboxes, setMailboxes] = React.useState<WorkspaceMailbox[]>([]);
  const [folderCounts, setFolderCounts] =
    React.useState<FolderCountsMap>(EMPTY_COUNTS);
  const [totalOpenCount, setTotalOpenCount] = React.useState(0);
  const [activeMailboxScope, setActiveMailboxScope] = React.useState("all");

  const activeScopeRef = React.useRef(activeMailboxScope);
  activeScopeRef.current = activeMailboxScope;

  const refreshMailboxes = React.useCallback(() => {
    fetch("/api/mailboxes")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.mailboxes)) {
          setMailboxes(
            data.mailboxes.map((mb: Record<string, unknown>) => ({
              id: String(mb.id || ""),
              name: String(mb.name || ""),
              email: String(mb.email || ""),
              status: String(mb.status || "connected"),
              syncStatus: mb.syncStatus ? String(mb.syncStatus) : "idle",
              syncProgress:
                (mb.syncProgress as MailboxSyncProgress | null | undefined) ??
                null,
              unassignedCount: Number(mb.unassignedCount || 0),
            }))
          );
        }
      })
      .catch(() => {
        // Retain previous mailboxes on transient network error
      });
  }, []);

  const forceRedirectToLogin = React.useCallback((errorReason?: string) => {
    if (typeof window === "undefined") return;
    fetch("/api/auth/me", { method: "DELETE" }).catch(() => {});
    const target = errorReason
      ? `/login?error=${encodeURIComponent(errorReason)}`
      : "/login";
    if (!window.location.pathname.startsWith("/login")) {
      clearAllClientCache();
      window.location.href = target;
    }
  }, []);

  const refreshCounts = React.useCallback((mailboxIdOverride?: string) => {
    const scope = mailboxIdOverride ?? activeScopeRef.current ?? "all";
    fetch(`/api/conversations/counts?mailboxId=${encodeURIComponent(scope)}`)
      .then((res) => {
        if (res.status === 401) {
          forceRedirectToLogin("session_expired");
          return null;
        }
        return res.ok ? res.json() : null;
      })
      .then((data) => {
        if (data?.counts) {
          setFolderCounts(data.counts);
          if (scope === "all") {
            setTotalOpenCount(Number(data.counts.open || 0));
          }
        }
      })
      .catch(() => {
        // Retain previous counts on transient network error
      });

    // If scoped to a specific mailbox, also keep totalOpenCount up to date if needed
    if (scope !== "all") {
      fetch("/api/conversations/counts?mailboxId=all")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.counts) {
            setTotalOpenCount(Number(data.counts.open || 0));
          }
        })
        .catch(() => {});
    }
  }, [forceRedirectToLogin]);

  const refreshAll = React.useCallback(() => {
    refreshMailboxes();
    refreshCounts();
  }, [refreshMailboxes, refreshCounts]);

  const currentUserIdRef = React.useRef("");
  currentUserIdRef.current = currentUser?.id || "";

  // Initial load of user, organizations, mailboxes, and folder counts (runs ONCE per session mount)
  React.useEffect(() => {
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.authenticated || !data?.user) {
          forceRedirectToLogin("session_expired");
          return;
        }
        setCurrentUser({
          id: data.user.userId || data.user.id || "",
          userId: data.user.userId || data.user.id || "",
          name: data.user.name || "User",
          email: data.user.email || "",
          image: data.user.image || null,
          role: data.user.role || "Agent",
          roleSlug: data.user.roleSlug || "",
          organizationName: data.user.organizationName || "Workspace",
          organizationSlug: data.user.organizationSlug || "",
          isSuperAdmin: Boolean(data.user.isSuperAdmin),
          sessionTimeoutMinutes: data.user.sessionTimeoutMinutes,
          idleTimeoutMinutes: data.user.idleTimeoutMinutes,
          permissions: data.user.permissions || {},
        });
      })
      .catch(() => {});

    fetch("/api/organizations")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.organizations && data.organizations.length > 0) {
          setOrganizations(data.organizations);
          const current =
            data.organizations.find((o: { isCurrent?: boolean }) => o.isCurrent) ||
            data.organizations[0];
          setSelectedTenant(current);
        }
      })
      .catch(() => {});

    refreshMailboxes();
    refreshCounts("all");
  }, [refreshMailboxes, refreshCounts, forceRedirectToLogin]);

  React.useEffect(() => {
    const onAvatarUpdated = (e: Event) => {
      const custom = e as CustomEvent<{ imageUrl: string | null }>;
      invalidateCached("team_members_list");
      setCurrentUser((prev) =>
        prev ? { ...prev, image: custom.detail?.imageUrl ?? null } : prev
      );
    };
    window.addEventListener("workspace:avatar-updated", onAvatarUpdated);
    return () => {
      window.removeEventListener("workspace:avatar-updated", onAvatarUpdated);
    };
  }, []);

  // Idle inactivity auto-logout timer (when configured on Organization settings)
  React.useEffect(() => {
    const idleMins = Number(currentUser?.idleTimeoutMinutes || 0);
    if (!idleMins || idleMins <= 0) return;

    let lastActivityAt = Date.now();
    let lastTouchUpdate = 0;

    const recordActivity = () => {
      const now = Date.now();
      if (now - lastTouchUpdate > 15000) {
        lastActivityAt = now;
        lastTouchUpdate = now;
      }
    };

    const events: Array<keyof WindowEventMap> = [
      "mousedown",
      "keydown",
      "scroll",
      "touchstart",
    ];
    for (const evt of events) {
      window.addEventListener(evt, recordActivity, { passive: true });
    }

    const idleCheck = setInterval(() => {
      if (Date.now() - lastActivityAt > idleMins * 60 * 1000) {
        forceRedirectToLogin("session_expired");
      }
    }, 30000);

    return () => {
      for (const evt of events) {
        window.removeEventListener(evt, recordActivity);
      }
      clearInterval(idleCheck);
    };
  }, [currentUser?.idleTimeoutMinutes, forceRedirectToLogin]);

  // Re-fetch scoped folder counts when activeMailboxScope changes
  React.useEffect(() => {
    refreshCounts(activeMailboxScope);
  }, [activeMailboxScope, refreshCounts]);

  // Debounced refresh on manual custom events (`inbox:refresh-counts`)
  const debounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleDebouncedRefresh = React.useCallback(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      refreshAll();
    }, 1000);
  }, [refreshAll]);

  React.useEffect(() => {
    const onRefresh = () => scheduleDebouncedRefresh();
    window.addEventListener("inbox:refresh-counts", onRefresh);
    return () => {
      window.removeEventListener("inbox:refresh-counts", onRefresh);
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [scheduleDebouncedRefresh]);

  // Single debounced real-time listener for workspace counts + instant auto-logout on deactivation
  useRealtimeStream((event) => {
    if (event.eventType === "session.revoked") {
      const targetUserId = String(event.data?.targetUserId || "");
      const reason = String(event.data?.reason || "account_deactivated");
      if (targetUserId && targetUserId === currentUserIdRef.current) {
        forceRedirectToLogin(reason);
      }
      return;
    }

    if (event.eventType === "mailbox.sync_progress") {
      const targetMailboxId = String(event.data?.mailboxId || "");
      const progress =
        (event.data?.syncProgress as MailboxSyncProgress | null | undefined) ??
        null;
      if (targetMailboxId) {
        setMailboxes((prev) =>
          prev.map((mb) =>
            mb.id === targetMailboxId
              ? {
                  ...mb,
                  syncProgress: progress,
                  syncStatus:
                    progress && progress.phase !== "idle" ? "syncing" : "idle",
                }
              : mb
          )
        );
      }
      if (!progress || progress.phase === "idle") {
        scheduleDebouncedRefresh();
      }
      return;
    }

    if (
      event.eventType === "presence.updated" ||
      event.eventType === "notification.created"
    ) {
      return;
    }
    scheduleDebouncedRefresh();
  });

  const value = React.useMemo<WorkspaceContextValue>(
    () => ({
      currentUser,
      organizations,
      selectedTenant,
      setSelectedTenant,
      mailboxes,
      folderCounts,
      totalOpenCount,
      activeMailboxScope,
      setActiveMailboxScope,
      refreshCounts,
      refreshMailboxes,
      refreshAll,
    }),
    [
      currentUser,
      organizations,
      selectedTenant,
      mailboxes,
      folderCounts,
      totalOpenCount,
      activeMailboxScope,
      refreshCounts,
      refreshMailboxes,
      refreshAll,
    ]
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = React.useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error("useWorkspace must be used within a WorkspaceProvider");
  }
  return ctx;
}


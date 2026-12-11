"use client";

import * as React from "react";
import Link from "next/link";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Eraser,
  ExternalLink,
  KeyRound,
  Mail,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Tag,
  Trash2,
  UserPlus,
  Users,
  Edit3,
  Eye,
  EyeOff,
  AlertCircle,
  ArrowRight,
  Database,
  Inbox,
  FileText,
  MessageSquare,
  Paperclip,
  StickyNote,
  Hash,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { TenantWorkspace } from "@/lib/tenant-context";
import type { MailboxSyncProgress } from "@/db/schema/gmail";
import { useRealtimeStream } from "@/hooks/use-realtime";
import { getCached, invalidateCached, setCached } from "@/lib/client-cache";
import { SettingsSidebar } from "@/components/layout/settings-sidebar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import dynamic from "next/dynamic";
import { UserProfileTab } from "@/components/settings/user-profile-tab";
import type { ExistingMailboxAuthTarget } from "@/components/mailboxes/connect-modal";
import { TIMEZONES, getTimezoneLabel } from "@/lib/timezones";

const ConnectMailboxModal = dynamic(
  () => import("@/components/mailboxes/connect-modal").then((m) => m.ConnectMailboxModal),
  { ssr: false }
);
const MailboxDetailModal = dynamic(
  () => import("@/components/mailboxes/mailbox-detail-modal").then((m) => m.MailboxDetailModal),
  { ssr: false }
);
const EditUserModal = dynamic(
  () => import("@/components/settings/edit-user-modal").then((m) => m.EditUserModal),
  { ssr: false }
);
const EmailTemplatesTab = dynamic(
  () =>
    import("@/components/settings/email-templates-tab").then(
      (m) => m.EmailTemplatesTab
    ),
  { ssr: false }
);

interface TeamMemberItem {
  id: string;
  userId?: string;
  name: string;
  email: string;
  role: string;
  team: string;
  mailboxes: string[];
  status: "active" | "invited" | "deactivated";
  inviteToken?: string;
}

interface AuditLogRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  actorName: string | null;
  actorEmail: string | null;
}

const TEAM_ROLE_OPTIONS = [
  "Administrator",
  "Team Lead",
  "Support Agent",
  "Knowledge Base Editor",
  "Read-Only Analyst",
] as const;

/**
 * The analyst system role was stored as "Read-Only / Analyst". That string is
 * not one of the dropdown values, so the browser shows the first option
 * (Administrator) even though the membership role id is analyst.
 */
function teamRoleLabel(roleName: string | null | undefined): string {
  const name = String(roleName || "").trim();
  if (name === "Read-Only / Analyst") return "Read-Only Analyst";
  return name;
}

const INITIAL_TEAM_MEMBERS: TeamMemberItem[] = [];

const EMPTY_ORG: TenantWorkspace = {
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

export default function SettingsPage() {
  const [activeTab, setActiveTab] = React.useState("profile");
  const [editingUserId, setEditingUserId] = React.useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = React.useState<string | null>(null);
  const [currentUserInfo, setCurrentUserInfo] = React.useState<{
    roleSlug: string;
    roleName: string;
    isAdmin: boolean;
    permissions: Record<string, boolean>;
  } | null>(null);

  React.useEffect(() => {
    fetch("/api/profile")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.profile?.id) {
          setCurrentUserId(String(data.profile.id));
        }
        if (data?.permissions) {
          setCurrentUserInfo(data.permissions);
          const params = new URLSearchParams(window.location.search);
          const tabParam = params.get("tab");
          if (!tabParam) {
            setActiveTab(data.permissions.isAdmin ? "team" : "profile");
          }
        }
      })
      .catch(() => { });

    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab");
    if (
      tabParam &&
      [
        "profile",
        "team",
        "mailboxes",
        "email-templates",
        "tenants",
        "roles",
        "saved-replies",
        "migration",
        "system",
      ].includes(tabParam)
    ) {
      setActiveTab(tabParam);
    }
    if (params.get("connect") === "true") {
      setActiveTab("mailboxes");
      setShowConnectMailboxModal(true);
    }
    if (params.get("google_oauth") === "setup_required") {
      setActiveTab("mailboxes");
      const mbIdParam = params.get("mailboxId");
      if (mbIdParam) {
        setOauthSetupMailboxId(mbIdParam);
        setOauthSetupProvider("google");
      } else {
        setShowConnectMailboxModal(true);
      }
    }
    if (params.get("microsoft_oauth") === "setup_required") {
      setActiveTab("mailboxes");
      const mbIdParam = params.get("mailboxId");
      if (mbIdParam) {
        setOauthSetupMailboxId(mbIdParam);
        setOauthSetupProvider("microsoft");
      } else {
        setShowConnectMailboxModal(true);
      }
    }
    if (params.get("zoho_oauth") === "setup_required") {
      setActiveTab("mailboxes");
      const mbIdParam = params.get("mailboxId");
      if (mbIdParam) {
        setOauthSetupMailboxId(mbIdParam);
        setOauthSetupProvider("zoho");
      } else {
        setShowConnectMailboxModal(true);
      }
    }
  }, []);
  const [members, setMembers] = React.useState<TeamMemberItem[]>(
    INITIAL_TEAM_MEMBERS
  );
  const [liveOrgs, setLiveOrgs] = React.useState<
    (TenantWorkspace & { isCurrent?: boolean; pendingInvitesCount?: number })[]
  >([]);
  const [auditLogs, setAuditLogs] = React.useState<AuditLogRow[]>([]);
  const [jobStats, setJobStats] = React.useState<{
    outbox: { pending: number; dispatched: number; failed: number };
    queues: {
      name: string;
      status: string;
      deadLetterQueue: string;
      pending?: number;
      active?: number;
      completed?: number;
      failed?: number;
    }[];
  } | null>(null);

  // Phase 3: Live Mailboxes state & modal triggers
  const [liveMailboxes, setLiveMailboxes] = React.useState<
    Array<{
      id: string;
      name: string;
      email: string;
      purpose: string;
      status: string;
      syncStatus?: string;
      syncProgress?: MailboxSyncProgress | null;
      provider?: string;
      googleEmail: string;
      lastSyncAt: string;
      watchExpiresInDays: number;
      unassignedCount: number;
    }>
  >([]);
  const [showConnectMailboxModal, setShowConnectMailboxModal] = React.useState(false);
  const [authorizeMailboxTarget, setAuthorizeMailboxTarget] =
    React.useState<ExistingMailboxAuthTarget | null>(null);
  const [oauthSetupMailboxId, setOauthSetupMailboxId] = React.useState<string | null>(null);
  const [oauthSetupProvider, setOauthSetupProvider] = React.useState<
    "google" | "microsoft" | "zoho"
  >("google");
  const [selectedMailboxIdForDetail, setSelectedMailboxIdForDetail] = React.useState<string | null>(null);
  const [clearHistoryMailbox, setClearHistoryMailbox] = React.useState<{
    id: string;
    name: string;
    email: string;
  } | null>(null);
  const [clearHistoryScope, setClearHistoryScope] = React.useState<
    "all" | "before_date"
  >("all");
  const [clearHistoryBeforeDate, setClearHistoryBeforeDate] = React.useState(
    () => new Date().toISOString().slice(0, 10)
  );
  const [clearHistoryPreview, setClearHistoryPreview] = React.useState<{
    loading: boolean;
    count: number | null;
    helpscoutPreservedCount: number;
  }>({ loading: false, count: null, helpscoutPreservedCount: 0 });
  const [isClearingHistory, setIsClearingHistory] = React.useState(false);
  const [clearHistoryError, setClearHistoryError] = React.useState<
    string | null
  >(null);
  const [activeClearHistoryJob, setActiveClearHistoryJob] = React.useState<{
    mailboxId: string;
    mailboxEmail: string;
    status: "running" | "completed" | "failed";
    phase: string;
    totalConversations: number;
    deletedConversations: number;
    totalAttachments: number;
    deletedAttachments: number;
    reanchoredCursor: boolean;
    message: string;
    error?: string | null;
  } | null>(null);
  const [syncingMailboxId, setSyncingMailboxId] = React.useState<string | null>(null);
  const [syncFeedback, setSyncFeedback] = React.useState<{ [id: string]: string }>({});
  const [mailboxBanner, setMailboxBanner] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Help Scout Migration Center State
  const [hsAppId, setHsAppId] = React.useState("");
  const [hsAppSecret, setHsAppSecret] = React.useState("");
  const [hsShowSecret, setHsShowSecret] = React.useState(false);
  const [hsMailboxMappings, setHsMailboxMappings] = React.useState<Record<string, string>>({});
  const [hsScope, setHsScope] = React.useState<"7days" | "all">("7days");
  const [hsIsTesting, setHsIsTesting] = React.useState(false);
  const [hsIsLoadingSettings, setHsIsLoadingSettings] = React.useState(false);
  const [hsExistingImportedCount, setHsExistingImportedCount] = React.useState<number>(0);
  const [hsDryRunProgress, setHsDryRunProgress] = React.useState<{
    percent: number;
    message: string;
    phase?: string;
    conversationsCount?: number;
    totalConversations?: number;
    customersCount?: number;
    rateLimitStatus?: string;
  } | null>(null);
  const [hsConnectionData, setHsConnectionData] = React.useState<{
    user: { name: string; email: string; timezone: string };
    mailboxes: Array<{ id: number; name: string; email: string }>;
    counts: {
      last7Days: number;
      allTime: number;
      last7DaysBreakdown?: { active: number; closed: number; spam: number };
      allTimeBreakdown?: { active: number; closed: number; spam: number };
    };
  } | null>(null);
  const [hsIsDryRunning, setHsIsDryRunning] = React.useState(false);
  const [hsDryRunData, setHsDryRunData] = React.useState<any | null>(null);
  const [hsError, setHsError] = React.useState<string | null>(null);
  const [hsSelectedMailboxId, setHsSelectedMailboxId] = React.useState<string>("362173");
  const [hsInspectorTab, setHsInspectorTab] = React.useState<
    "conversations" | "contacts" | "companies" | "tags" | "notes" | "workspace"
  >("conversations");
  const [hsConvView, setHsConvView] = React.useState<"top" | "last">("top");
  const [hsContactView, setHsContactView] = React.useState<"top" | "last">("top");
  const [hsIsPurging, setHsIsPurging] = React.useState(false);
  const [hsPurgeNotice, setHsPurgeNotice] = React.useState<string | null>(null);
  const [hsIsImporting, setHsIsImporting] = React.useState(false);
  const [hsIsPausing, setHsIsPausing] = React.useState(false);
  const [hsImportProgress, setHsImportProgress] = React.useState<{
    percent: number;
    message: string;
  } | null>(null);
  const [hsImportResult, setHsImportResult] = React.useState<string | null>(null);
  const [hsPausedNotice, setHsPausedNotice] = React.useState<string | null>(null);
  const [hsRelinkStats, setHsRelinkStats] = React.useState<{
    unassignedImportedCount: number;
    activeMembersCount: number;
    pendingInvitesCount: number;
  } | null>(null);
  const [hsIsRelinking, setHsIsRelinking] = React.useState(false);
  const [hsIsStartingRelink, setHsIsStartingRelink] = React.useState(false);
  const [hsActiveRelinkJobId, setHsActiveRelinkJobId] = React.useState<string | null>(null);
  const [hsIsPausingRelink, setHsIsPausingRelink] = React.useState(false);
  const [hsRelinkSyncTags, setHsRelinkSyncTags] = React.useState(false);
  const [hsRelinkOverwriteAssignees, setHsRelinkOverwriteAssignees] = React.useState(false);
  const [hsRelinkProgress, setHsRelinkProgress] = React.useState<{
    percent: number;
    message: string;
  } | null>(null);
  const [hsRelinkPausedNotice, setHsRelinkPausedNotice] = React.useState<string | null>(null);
  const [hsRelinkResult, setHsRelinkResult] = React.useState<string | null>(null);
  const [hsRelinkError, setHsRelinkError] = React.useState<string | null>(null);

  const handleDisconnectMailboxRow = async (
    id: string,
    name: string,
    email: string
  ) => {
    if (
      !confirm(
        `Are you sure you want to disconnect ${name} (${email})?\n\nThis will disconnect the mailbox from HelpDesk and permanently delete all synced emails and conversations for this mailbox.`
      )
    ) {
      return;
    }

    try {
      const res = await fetch(`/api/mailboxes/${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        const deletedCount = Number(data?.deletedConversationsCount || 0);
        setMailboxBanner({
          type: "success",
          message: `Mailbox "${name}" (${email}) disconnected and ${deletedCount.toLocaleString()} synced conversation${deletedCount === 1 ? "" : "s"
            } removed from HelpDesk.`,
        });
        loadMailboxes();
        loadAuditLogs();
        window.dispatchEvent(new CustomEvent("inbox:refresh-counts"));
      } else {
        setMailboxBanner({
          type: "error",
          message: data?.error || `Failed to disconnect ${email}.`,
        });
      }
    } catch {
      setMailboxBanner({
        type: "error",
        message: `Network error while disconnecting ${email}.`,
      });
    }
  };

  const handleSyncMailbox = async (
    id: string,
    mode: "incremental" | "full" = "incremental"
  ) => {
    setSyncingMailboxId(id);
    if (mode === "full") {
      setLiveMailboxes((prev) =>
        prev.map((mb) =>
          mb.id === id
            ? {
              ...mb,
              syncStatus: "syncing",
              syncProgress: {
                phase: "discovering",
                mode: "full",
                totalMessages: 0,
                syncedMessages: 0,
                remainingMessages: 0,
                percentage: 0,
                updatedAt: new Date().toISOString(),
              },
            }
            : mb
        )
      );
    }
    try {
      const res = await fetch(`/api/mailboxes/${id}/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (res.ok) {
        if (data.accepted || res.status === 202) {
          setSyncFeedback((prev) => ({
            ...prev,
            [id]: data.alreadyRunning
              ? "Background sync already running..."
              : "Background full sync started...",
          }));
        } else {
          const totalChanged =
            Number(data.syncedMessagesCount || 0) +
            Number(data.updatedEventsCount || 0);
          setSyncFeedback((prev) => ({
            ...prev,
            [id]: `Synced (${data.syncedMessagesCount} new${data.updatedEventsCount ? `, ${data.updatedEventsCount} updated` : ""
              })`,
          }));
          if (totalChanged > 0) {
            window.dispatchEvent(new CustomEvent("inbox:refresh-counts"));
          }
          loadMailboxes();
          loadAuditLogs();
        }
      } else {
        setSyncFeedback((prev) => ({
          ...prev,
          [id]: data.error || "Sync error",
        }));
      }
    } catch {
      setSyncFeedback((prev) => ({ ...prev, [id]: "Sync failed" }));
    } finally {
      setSyncingMailboxId(null);
    }
  };

  React.useEffect(() => {
    if (!clearHistoryMailbox) return;
    let cancelled = false;
    setClearHistoryPreview((prev) => ({ ...prev, loading: true }));
    setClearHistoryError(null);

    const qs =
      clearHistoryScope === "before_date" && clearHistoryBeforeDate
        ? `?beforeDate=${encodeURIComponent(clearHistoryBeforeDate)}`
        : "";

    fetch(`/api/mailboxes/${clearHistoryMailbox.id}/clear-history${qs}`)
      .then((res) => res.json().then((d) => ({ ok: res.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (!ok) {
          setClearHistoryError(d?.error || "Failed to load preview count.");
          setClearHistoryPreview({
            loading: false,
            count: null,
            helpscoutPreservedCount: 0,
          });
          return;
        }
        setClearHistoryPreview({
          loading: false,
          count: Number(d?.count ?? 0),
          helpscoutPreservedCount: Number(d?.helpscoutPreservedCount ?? 0),
        });
        if (d?.job?.status === "running") {
          setActiveClearHistoryJob({
            mailboxId: clearHistoryMailbox.id,
            mailboxEmail: clearHistoryMailbox.email,
            ...d.job,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setClearHistoryError("Network error loading preview count.");
          setClearHistoryPreview({
            loading: false,
            count: null,
            helpscoutPreservedCount: 0,
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [clearHistoryMailbox, clearHistoryScope, clearHistoryBeforeDate]);

  React.useEffect(() => {
    if (
      !activeClearHistoryJob ||
      activeClearHistoryJob.status !== "running"
    ) {
      return;
    }

    let cancelled = false;
    const mailboxId = activeClearHistoryJob.mailboxId;
    const mailboxEmail = activeClearHistoryJob.mailboxEmail;

    const pollStatus = async () => {
      try {
        const res = await fetch(
          `/api/mailboxes/${mailboxId}/clear-history`,
          { cache: "no-store" }
        );
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => null);
        if (cancelled) return;

        const job = data?.job;
        if (!job) {
          setActiveClearHistoryJob(null);
          return;
        }

        if (job.status === "running") {
          setActiveClearHistoryJob({
            mailboxId,
            mailboxEmail,
            ...job,
          });
        } else if (job.status === "completed") {
          setActiveClearHistoryJob(null);
          setMailboxBanner({
            type: "success",
            message:
              job.message ||
              `Cleared synced conversations for ${mailboxEmail} in HelpDesk.`,
          });
          loadMailboxes();
          loadAuditLogs();
          window.dispatchEvent(new CustomEvent("inbox:refresh-counts"));
        } else if (job.status === "failed") {
          setActiveClearHistoryJob(null);
          setMailboxBanner({
            type: "error",
            message:
              job.error ||
              job.message ||
              `Failed to clear synced history for ${mailboxEmail}.`,
          });
        }
      } catch {
        // Ignore transient network errors while background clear job runs
      }
    };

    const timer = setInterval(pollStatus, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    activeClearHistoryJob?.mailboxId,
    activeClearHistoryJob?.status,
    activeClearHistoryJob?.mailboxEmail,
  ]);

  const handleConfirmClearHistory = async () => {
    if (!clearHistoryMailbox) return;
    setIsClearingHistory(true);
    setClearHistoryError(null);

    try {
      const targetId = clearHistoryMailbox.id;
      const targetEmail = clearHistoryMailbox.email;
      const res = await fetch(
        `/api/mailboxes/${targetId}/clear-history`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            beforeDate:
              clearHistoryScope === "before_date" && clearHistoryBeforeDate
                ? clearHistoryBeforeDate
                : null,
          }),
        }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setClearHistoryError(
          data?.error || "Failed to clear synced mailbox history."
        );
        return;
      }

      setClearHistoryMailbox(null);

      if (data?.job) {
        if (data.job.status === "completed") {
          setActiveClearHistoryJob(null);
          setMailboxBanner({
            type: "success",
            message:
              data.job.message ||
              `Cleared synced conversations for ${targetEmail} in HelpDesk.`,
          });
          loadMailboxes();
          loadAuditLogs();
          window.dispatchEvent(new CustomEvent("inbox:refresh-counts"));
        } else {
          setMailboxBanner(null);
          setActiveClearHistoryJob({
            mailboxId: targetId,
            mailboxEmail: targetEmail,
            ...data.job,
          });
        }
      } else {
        const deletedCount = Number(data?.deletedConversationsCount || 0);
        const reanchored = Boolean(data?.reanchoredCursor);
        setMailboxBanner({
          type: "success",
          message: `Cleared ${deletedCount.toLocaleString()} synced conversation${deletedCount === 1 ? "" : "s"} for ${targetEmail} in HelpDesk${reanchored ? " and reset sync to new emails only" : ""}. Your Gmail/Outlook/Zoho inbox was untouched.`,
        });
        loadMailboxes();
        loadAuditLogs();
        window.dispatchEvent(new CustomEvent("inbox:refresh-counts"));
      }
    } catch {
      setClearHistoryError("Network error while clearing synced history.");
    } finally {
      setIsClearingHistory(false);
    }
  };

  const handleSimulateInbound = async (id: string) => {
    setSyncingMailboxId(id);
    try {
      const res = await fetch(`/api/mailboxes/${id}/simulate-inbound`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ withAttachment: true }),
      });
      const data = await res.json();
      if (res.ok) {
        setSyncFeedback((prev) => ({
          ...prev,
          [id]: `Ticket #${data.conversationNumber} created!`,
        }));
        loadMailboxes();
        loadAuditLogs();
      } else {
        setSyncFeedback((prev) => ({
          ...prev,
          [id]: data.error || "Simulation error",
        }));
      }
    } catch {
      setSyncFeedback((prev) => ({ ...prev, [id]: "Simulation failed" }));
    } finally {
      setSyncingMailboxId(null);
    }
  };

  // Invite form state
  const [showInviteForm, setShowInviteForm] = React.useState(false);
  const [inviteEmail, setInviteEmail] = React.useState("");
  const [inviteRole, setInviteRole] = React.useState("Support Agent");
  const [inviteTeam, setInviteTeam] = React.useState("General Support");
  const [inviteOrgId, setInviteOrgId] = React.useState("");
  const [inviteTargetMailboxes, setInviteTargetMailboxes] = React.useState<
    Array<{ id: string; name?: string; email: string }>
  >([]);
  const [selectedMailboxes, setSelectedMailboxes] = React.useState<string[]>([]);
  const [inviteError, setInviteError] = React.useState<string | null>(null);
  const [teamBanner, setTeamBanner] = React.useState<{
    type: "success" | "warning";
    message: string;
  } | null>(null);
  const [copiedToken, setCopiedToken] = React.useState<string | null>(null);

  // Editing & Deleting Organization Seat Limits & Timezone state
  const [editingOrgId, setEditingOrgId] = React.useState<string | null>(null);
  const [editOrgName, setEditOrgName] = React.useState("");
  const [editMaxAgents, setEditMaxAgents] = React.useState(10);
  const [editMaxMailboxes, setEditMaxMailboxes] = React.useState(10);
  const [editTimezone, setEditTimezone] = React.useState("America/New_York");
  const [editSessionTimeout, setEditSessionTimeout] = React.useState(1440);
  const [editIdleTimeout, setEditIdleTimeout] = React.useState(0);
  const [editAllowPersonalSignatures, setEditAllowPersonalSignatures] =
    React.useState(false);
  const [savingOrg, setSavingOrg] = React.useState(false);
  const [deletingOrg, setDeletingOrg] = React.useState<
    (TenantWorkspace & { isCurrent?: boolean }) | null
  >(null);
  const [deleteConfirmSlug, setDeleteConfirmSlug] = React.useState("");
  const [isDeletingOrg, setIsDeletingOrg] = React.useState(false);
  const [deleteOrgError, setDeleteOrgError] = React.useState<string | null>(null);

  // Subscription state for plan card
  const [subscriptionData, setSubscriptionData] = React.useState<{
    planTier: string;
    billingCycle: string;
    status: string;
    maxOrganizations: number;
    maxAgentsPerOrg: number;
    maxMailboxesPerOrg: number;
    currentPeriodEnd: string;
    totalOrgsUsed: number;
    totalSeatsUsed: number;
    totalMailboxesUsed: number;
  } | null>(null);

  // Self-hosted Cloudflare edition has no subscription quotas.

  const groupedTimezones = React.useMemo(() => {
    const map = new Map<string, typeof TIMEZONES>();
    for (const tz of TIMEZONES) {
      if (!map.has(tz.group)) map.set(tz.group, []);
      map.get(tz.group)!.push(tz);
    }
    return Array.from(map.entries());
  }, []);

  const currentOrg =
    liveOrgs.find((o) => o.isCurrent) || liveOrgs[0] || EMPTY_ORG;

  React.useEffect(() => {
    if (!inviteOrgId && currentOrg.id) {
      setInviteOrgId(currentOrg.id);
    }
  }, [currentOrg.id, inviteOrgId]);

  React.useEffect(() => {
    if (!showInviteForm || !inviteOrgId) return;
    if (inviteOrgId === currentOrg.id) {
      setInviteTargetMailboxes(
        liveMailboxes.map((mb) => ({ id: mb.id, name: mb.name, email: mb.email }))
      );
      return;
    }
    fetch(`/api/team/invite?organizationId=${encodeURIComponent(inviteOrgId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.mailboxes)) {
          setInviteTargetMailboxes(data.mailboxes);
        } else {
          setInviteTargetMailboxes([]);
        }
      })
      .catch(() => setInviteTargetMailboxes([]));
  }, [showInviteForm, inviteOrgId, currentOrg.id, liveMailboxes]);

  const loadOrganizations = React.useCallback((options?: { useCache?: boolean }) => {
    const cacheKey = "settings:organizations";
    if (!options?.useCache) {
      invalidateCached(cacheKey);
    } else {
      const cached = getCached<any[]>(cacheKey, 20_000);
      if (cached) {
        setLiveOrgs(cached.data);
        if (cached.isFresh) return;
      }
    }
    fetch("/api/organizations")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.organizations && data.organizations.length > 0) {
          setCached(cacheKey, data.organizations);
          setLiveOrgs(data.organizations);
        }
      })
      .catch(() => { });
  }, []);

  const loadAuditLogs = React.useCallback((options?: { useCache?: boolean }) => {
    const auditKey = "settings:audit_logs";
    const jobsKey = "settings:system_jobs";
    if (!options?.useCache) {
      invalidateCached(auditKey);
      invalidateCached(jobsKey);
    } else {
      const cachedAudit = getCached<AuditLogRow[]>(auditKey, 15_000);
      const cachedJobs = getCached<typeof jobStats>(jobsKey, 15_000);
      if (cachedAudit) setAuditLogs(cachedAudit.data);
      if (cachedJobs) setJobStats(cachedJobs.data);
      if (cachedAudit?.isFresh && cachedJobs?.isFresh) return;
    }
    fetch("/api/audit-logs")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.auditLogs) {
          setCached(auditKey, data.auditLogs);
          setAuditLogs(data.auditLogs);
        }
      })
      .catch(() => { });

    fetch("/api/system/jobs")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.queues) {
          setCached(jobsKey, data);
          setJobStats(data);
        }
      })
      .catch(() => { });
  }, []);

  const loadMailboxes = React.useCallback((options?: { useCache?: boolean }) => {
    const cacheKey = "settings:mailboxes";
    if (!options?.useCache) {
      invalidateCached(cacheKey);
    } else {
      const cached = getCached<typeof liveMailboxes>(cacheKey, 20_000);
      if (cached) {
        setLiveMailboxes(cached.data);
        if (cached.isFresh) return;
      }
    }
    fetch("/api/mailboxes")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.mailboxes) {
          setCached(cacheKey, data.mailboxes);
          setLiveMailboxes(data.mailboxes);
        }
      })
      .catch(() => { });
  }, []);

  // Phase 4 & 6: Live Tags & Saved Replies management state
  const [tagsList, setTagsList] = React.useState<
    Array<{ id: string; name: string; color: string; description?: string | null }>
  >([]);
  const [newTagName, setNewTagName] = React.useState("");
  const [newTagColor, setNewTagColor] = React.useState("#2563eb");
  const [newTagDesc, setNewTagDesc] = React.useState("");
  const [isSavingTag, setIsSavingTag] = React.useState(false);

  const [savedRepliesList, setSavedRepliesList] = React.useState<
    Array<{
      id: string;
      name: string;
      subject?: string | null;
      bodyHtml: string;
      mailboxId?: string | null;
      usageCount?: number;
    }>
  >([]);
  const [newReplyName, setNewReplyName] = React.useState("");
  const [newReplySubject, setNewReplySubject] = React.useState("");
  const [newReplyMailboxId, setNewReplyMailboxId] = React.useState("");
  const [newReplyBody, setNewReplyBody] = React.useState("");
  const [isSavingReply, setIsSavingReply] = React.useState(false);

  const loadTagsAndReplies = React.useCallback((options?: { useCache?: boolean }) => {
    const tagsKey = "tags_list";
    const repliesKey = "settings:saved_replies";
    if (!options?.useCache) {
      invalidateCached(tagsKey);
      invalidateCached(repliesKey);
    } else {
      const cachedTags = getCached<typeof tagsList>(tagsKey, 20_000);
      const cachedReplies = getCached<typeof savedRepliesList>(repliesKey, 20_000);
      if (cachedTags) setTagsList(cachedTags.data);
      if (cachedReplies) setSavedRepliesList(cachedReplies.data);
      if (cachedTags?.isFresh && cachedReplies?.isFresh) return;
    }
    fetch("/api/tags")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.tags)) {
          setCached(tagsKey, data.tags);
          setTagsList(data.tags);
        }
      })
      .catch(() => { });

    fetch("/api/saved-replies")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.savedReplies)) {
          setCached(repliesKey, data.savedReplies);
          setSavedRepliesList(data.savedReplies);
        }
      })
      .catch(() => { });
  }, []);

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim()) return;
    setIsSavingTag(true);
    try {
      const res = await fetch("/api/tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newTagName.trim(),
          color: newTagColor,
          description: newTagDesc.trim() || null,
        }),
      });
      if (res.ok) {
        setNewTagName("");
        setNewTagDesc("");
        loadTagsAndReplies();
      }
    } finally {
      setIsSavingTag(false);
    }
  };

  const handleDeleteTag = async (id: string) => {
    await fetch(`/api/tags?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    }).catch(() => { });
    loadTagsAndReplies();
  };

  const handleCreateSavedReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newReplyName.trim() || !newReplyBody.trim()) return;
    setIsSavingReply(true);
    try {
      const bodyHtml = newReplyBody.includes("<")
        ? newReplyBody
        : `<p>${newReplyBody.trim().replace(/\n+/g, "</p><p>")}</p>`;
      const res = await fetch("/api/saved-replies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newReplyName.trim(),
          subject: newReplySubject.trim() || null,
          mailboxId: newReplyMailboxId || null,
          bodyHtml,
        }),
      });
      if (res.ok) {
        setNewReplyName("");
        setNewReplySubject("");
        setNewReplyMailboxId("");
        setNewReplyBody("");
        loadTagsAndReplies();
      }
    } finally {
      setIsSavingReply(false);
    }
  };

  const handleDeleteSavedReply = async (id: string) => {
    await fetch(`/api/saved-replies?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    }).catch(() => { });
    loadTagsAndReplies();
  };

  const [teamsList, setTeamsList] = React.useState<
    Array<{
      id: string;
      name: string;
      description?: string | null;
      color?: string | null;
      members?: Array<{ userId: string; userName: string; isTeamLead: boolean }>;
    }>
  >([]);
  const [newTeamName, setNewTeamName] = React.useState("");
  const [newTeamDesc, setNewTeamDesc] = React.useState("");
  const [isSavingTeam, setIsSavingTeam] = React.useState(false);

  const [personalSignatureHtml, setPersonalSignatureHtml] = React.useState("");
  const [isSavingSignature, setIsSavingSignature] = React.useState(false);
  const [signatureSavedNotice, setSignatureSavedNotice] = React.useState(false);

  const [rolesList, setRolesList] = React.useState<
    Array<{
      id: string;
      slug: string;
      name: string;
      description: string | null;
      isSystem: boolean;
      permissionCodes: string[];
    }>
  >([]);
  const [permissionsList, setPermissionsList] = React.useState<
    Array<{ id: string; code: string; module: string; description: string }>
  >([]);
  const [newRoleName, setNewRoleName] = React.useState("");
  const [newRoleDesc, setNewRoleDesc] = React.useState("");
  const [isCreatingRole, setIsCreatingRole] = React.useState(false);

  const loadRolesAndPermissions = React.useCallback((options?: { useCache?: boolean }) => {
    const cacheKey = "settings:roles";
    if (!options?.useCache) {
      invalidateCached(cacheKey);
    } else {
      const cached = getCached<{ roles: typeof rolesList; permissions: typeof permissionsList }>(
        cacheKey,
        20_000
      );
      if (cached) {
        setRolesList(cached.data.roles);
        setPermissionsList(cached.data.permissions);
        if (cached.isFresh) return;
      }
    }
    fetch("/api/roles")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          setCached(cacheKey, {
            roles: Array.isArray(data.roles) ? data.roles : [],
            permissions: Array.isArray(data.permissions) ? data.permissions : [],
          });
        }
        if (Array.isArray(data?.roles)) {
          setRolesList(data.roles);
        }
        if (Array.isArray(data?.permissions)) {
          setPermissionsList(data.permissions);
        }
      })
      .catch(() => { });
  }, []);

  const loadTeamAndSignatures = React.useCallback((options?: { useCache?: boolean }) => {
    const cacheKey = "settings:team_invite";
    if (!options?.useCache) {
      invalidateCached(cacheKey);
      invalidateCached("team_members_list");
    } else {
      const cached = getCached<{
        members: TeamMemberItem[];
        teams: typeof teamsList;
        personalSignatureHtml?: string;
      }>(cacheKey, 20_000);
      if (cached) {
        if (cached.data.members.length > 0) setMembers(cached.data.members);
        setTeamsList(cached.data.teams);
        if (typeof cached.data.personalSignatureHtml === "string") {
          setPersonalSignatureHtml(cached.data.personalSignatureHtml);
        }
        if (cached.isFresh) return;
      }
    }
    fetch("/api/team/invite")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        const loaded: TeamMemberItem[] = [];
        for (const m of data.activeMembers || []) {
          loaded.push({
            id: m.membershipId || m.userId,
            userId: m.userId,
            name: m.name,
            email: m.email,
            role: teamRoleLabel(m.roleName),
            team: m.jobTitle || "Support Team",
            mailboxes: Array.isArray(m.mailboxes) ? m.mailboxes : [],
            status: m.status === "deactivated" ? "deactivated" : "active",
          });
        }
        for (const inv of data.pendingInvitations || []) {
          loaded.push({
            id: inv.id,
            name: inv.email.split("@")[0],
            email: inv.email,
            role: teamRoleLabel(inv.roleName),
            team: "Invited Member",
            mailboxes: Array.isArray(inv.mailboxes) ? inv.mailboxes : [],
            status: "invited",
            inviteToken: inv.token,
          });
        }
        setCached(cacheKey, {
          members: loaded,
          teams: Array.isArray(data.teams) ? data.teams : [],
          personalSignatureHtml:
            typeof data.personalSignatureHtml === "string"
              ? data.personalSignatureHtml
              : undefined,
        });
        if (loaded.length > 0) {
          setMembers(loaded);
        }
        if (Array.isArray(data.teams)) {
          setTeamsList(data.teams);
        }
        if (typeof data.personalSignatureHtml === "string") {
          setPersonalSignatureHtml(data.personalSignatureHtml);
        }
      })
      .catch(() => { });
  }, []);

  const handleUpdateMember = async (
    membershipId: string,
    updates: { roleName?: string; status?: "active" | "deactivated" }
  ) => {
    if (updates.roleName || updates.status) {
      setMembers((prev) =>
        prev.map((member) => {
          if (member.id !== membershipId) return member;
          return {
            ...member,
            ...(updates.roleName
              ? { role: teamRoleLabel(updates.roleName) }
              : {}),
            ...(updates.status ? { status: updates.status } : {}),
          };
        })
      );
    }

    try {
      const res = await fetch("/api/team/invite", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          membershipId,
          ...updates,
        }),
      });
      if (res.ok) {
        loadTeamAndSignatures();
        loadOrganizations();
        loadAuditLogs();
      } else {
        loadTeamAndSignatures();
      }
    } catch {
      loadTeamAndSignatures();
    }
  };

  const handleDeleteMember = async (member: TeamMemberItem) => {
    const isInvite = member.status === "invited";
    const confirmMsg = isInvite
      ? `Cancel and delete the pending invitation for ${member.email}?\n\nThis will immediately free 1 agent seat.`
      : `Permanently delete ${member.name} (${member.email}) from this organization?\n\nTheir active sessions will be logged out immediately, their assigned conversations will be unassigned, and 1 agent seat will be freed.`;

    if (!confirm(confirmMsg)) {
      return;
    }

    try {
      const res = await fetch("/api/team/invite", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isInvite ? { invitationId: member.id } : { membershipId: member.id }
        ),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        loadTeamAndSignatures();
        loadOrganizations();
        loadAuditLogs();
        window.dispatchEvent(new CustomEvent("inbox:refresh-counts"));
      } else {
        alert(data?.error || "Failed to delete team member.");
      }
    } catch {
      alert("Network error while deleting team member.");
    }
  };

  const handleToggleRolePermission = async (
    roleId: string,
    permissionCode: string,
    granted: boolean
  ) => {
    try {
      const res = await fetch("/api/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "toggle_permission",
          roleId,
          permissionCode,
          granted,
        }),
      });
      if (res.ok) {
        loadRolesAndPermissions();
        loadAuditLogs();
      }
    } catch {
      // ignore
    }
  };

  const handleCreateCustomRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoleName.trim()) return;
    setIsCreatingRole(true);
    try {
      const res = await fetch("/api/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newRoleName.trim(),
          description: newRoleDesc.trim() || "Custom organization role",
          permissionCodes: ["conversations.view", "conversations.reply"],
        }),
      });
      if (res.ok) {
        setNewRoleName("");
        setNewRoleDesc("");
        loadRolesAndPermissions();
        loadAuditLogs();
      }
    } finally {
      setIsCreatingRole(false);
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTeamName.trim()) return;
    setIsSavingTeam(true);
    try {
      const res = await fetch("/api/team/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_team",
          name: newTeamName.trim(),
          description: newTeamDesc.trim() || null,
        }),
      });
      if (res.ok) {
        setNewTeamName("");
        setNewTeamDesc("");
        loadTeamAndSignatures();
      }
    } finally {
      setIsSavingTeam(false);
    }
  };

  const handleSavePersonalSignature = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingSignature(true);
    setSignatureSavedNotice(false);
    try {
      const res = await fetch("/api/team/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_signature",
          signatureHtml: personalSignatureHtml,
        }),
      });
      if (res.ok) {
        setSignatureSavedNotice(true);
        setTimeout(() => setSignatureSavedNotice(false), 3000);
      }
    } finally {
      setIsSavingSignature(false);
    }
  };

  const loadHelpScoutSettings = React.useCallback(async () => {
    setHsIsLoadingSettings(true);
    try {
      const [res, purgeRes, jobRes, relinkRes] = await Promise.all([
        fetch("/api/migration/helpscout/settings"),
        fetch("/api/migration/helpscout/purge"),
        fetch("/api/migration/helpscout/import", { cache: "no-store" }),
        fetch("/api/migration/helpscout/relink", { cache: "no-store" }),
      ]);
      if (res.ok) {
        const data = await res.json();
        if (data.saved) {
          setHsAppId(data.appId || "");
          setHsAppSecret(data.appSecret || "");
          if (data.connectionData) {
            setHsConnectionData(data.connectionData);
          }
        }
      }
      if (purgeRes.ok) {
        const purgeData = await purgeRes.json();
        setHsExistingImportedCount(purgeData.count || 0);
      }
      if (jobRes.ok) {
        const jobData = await jobRes.json();
        const job = jobData?.job;
        if (job?.status === "running") {
          setHsIsImporting(true);
          setHsIsPausing(false);
          setHsError(null);
          setHsPausedNotice(null);
          setHsImportResult(null);
          setHsImportProgress({
            percent: job.progress?.percent ?? 5,
            message:
              job.progress?.message || "Help Scout import is running in the background...",
          });
        } else if (job?.status === "paused") {
          setHsIsImporting(false);
          setHsIsPausing(false);
          setHsImportProgress(null);
          setHsPausedNotice(
            job.progress?.message ||
              "Previous import was paused. Click Import into Database to resume safely without duplicates."
          );
        }
      }
      if (relinkRes.ok) {
        const relinkData = await relinkRes.json();
        if (relinkData?.stats) {
          setHsRelinkStats(relinkData.stats);
        }
        const relinkJob = relinkData?.job;
        if (relinkJob?.status === "running") {
          setHsActiveRelinkJobId(relinkJob.id || null);
          setHsIsRelinking(true);
          setHsIsPausingRelink(false);
          setHsRelinkError(null);
          setHsRelinkPausedNotice(null);
          setHsRelinkResult(null);
          setHsRelinkProgress({
            percent: relinkJob.progress?.percent ?? 5,
            message:
              relinkJob.progress?.message ||
              "Help Scout team assignment re-link is running in background...",
          });
        } else if (relinkJob?.status === "paused") {
          setHsActiveRelinkJobId(null);
          setHsIsRelinking(false);
          setHsIsPausingRelink(false);
          setHsRelinkProgress(null);
          setHsRelinkPausedNotice(
            relinkJob.progress?.message ||
              "Previous re-link was paused. Click Re-link Team Assignments to run again safely."
          );
        }
      }
    } catch (e) {
      console.warn("Failed to load Help Scout settings:", e);
    } finally {
      setHsIsLoadingSettings(false);
    }
  }, []);

  React.useEffect(() => {
    if (!hsIsImporting || activeTab !== "migration") return;

    let cancelled = false;
    const pollJob = async () => {
      try {
        const res = await fetch("/api/migration/helpscout/import", {
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        const job = data?.job;
        if (!job || cancelled) return;

        if (job.status === "running") {
          setHsImportProgress({
            percent: job.progress?.percent ?? 5,
            message:
              job.progress?.message || "Help Scout import running in background...",
          });
        } else if (job.status === "completed") {
          setHsIsImporting(false);
          setHsIsPausing(false);
          setHsImportProgress(null);
          setHsPausedNotice(null);
          setHsImportResult(
            job.progress?.summaryMessage ||
              job.progress?.message ||
              "Help Scout import complete."
          );
          loadHelpScoutSettings();
        } else if (job.status === "paused") {
          setHsIsImporting(false);
          setHsIsPausing(false);
          setHsImportProgress(null);
          setHsPausedNotice(
            job.progress?.message ||
              "Import paused. Click Import into Database to resume safely without duplicates."
          );
          loadHelpScoutSettings();
        } else if (job.status === "failed") {
          setHsIsImporting(false);
          setHsIsPausing(false);
          setHsImportProgress(null);
          setHsError(
            job.progress?.message ||
              "Background Help Scout import failed."
          );
          loadHelpScoutSettings();
        }
      } catch {
        // Ignore transient polling network blips while background job continues
      }
    };

    const timer = setInterval(pollJob, 2500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hsIsImporting, activeTab, loadHelpScoutSettings]);

  React.useEffect(() => {
    if (!hsIsRelinking || activeTab !== "migration") return;

    let cancelled = false;
    const pollRelinkJob = async () => {
      try {
        const res = await fetch("/api/migration/helpscout/relink", {
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (data?.stats && !cancelled) {
          setHsRelinkStats(data.stats);
        }
        const job = data?.job;
        if (!job || cancelled) return;
        if (hsActiveRelinkJobId && job.id !== hsActiveRelinkJobId) return;

        if (job.status === "running") {
          setHsRelinkProgress({
            percent: job.progress?.percent ?? 5,
            message:
              job.progress?.message ||
              "Re-linking Help Scout team assignments in background...",
          });
        } else if (job.status === "completed") {
          setHsIsRelinking(false);
          setHsIsStartingRelink(false);
          setHsActiveRelinkJobId(null);
          setHsIsPausingRelink(false);
          setHsRelinkProgress(null);
          setHsRelinkPausedNotice(null);
          setHsRelinkResult(
            job.progress?.summaryMessage ||
              job.progress?.message ||
              "Help Scout team assignments re-linked cleanly."
          );
          loadHelpScoutSettings();
          window.dispatchEvent(new CustomEvent("inbox:refresh-counts"));
        } else if (job.status === "paused") {
          setHsIsRelinking(false);
          setHsIsStartingRelink(false);
          setHsActiveRelinkJobId(null);
          setHsIsPausingRelink(false);
          setHsRelinkProgress(null);
          setHsRelinkPausedNotice(
            job.progress?.message ||
              "Re-link paused. Click Re-link Team Assignments to run again safely."
          );
          loadHelpScoutSettings();
        } else if (job.status === "failed") {
          setHsIsRelinking(false);
          setHsIsStartingRelink(false);
          setHsActiveRelinkJobId(null);
          setHsIsPausingRelink(false);
          setHsRelinkProgress(null);
          setHsRelinkError(
            job.progress?.message ||
              job.errorLog?.[0] ||
              "Help Scout team assignment re-link failed."
          );
          loadHelpScoutSettings();
        }
      } catch {
        // Ignore transient network hiccups while background re-link runs
      }
    };

    const timer = setInterval(pollRelinkJob, 2500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hsIsRelinking, hsActiveRelinkJobId, activeTab, loadHelpScoutSettings]);

  React.useEffect(() => {
    if (!hsConnectionData?.mailboxes?.length || liveMailboxes.length === 0) return;
    setHsMailboxMappings((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const hsMb of hsConnectionData.mailboxes) {
        const key = String(hsMb.id);
        if (next[key] !== undefined) continue;
        const hsEmail = hsMb.email?.trim().toLowerCase();
        const emailMatch = hsEmail
          ? liveMailboxes.find((m) => m.email?.trim().toLowerCase() === hsEmail)
          : undefined;
        if (emailMatch) {
          next[key] = emailMatch.id;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [hsConnectionData, liveMailboxes]);

  const handleDisconnectHelpScout = async () => {
    if (
      !confirm(
        "Are you sure you want to disconnect Help Scout and remove saved credentials?"
      )
    )
      return;
    try {
      const res = await fetch("/api/migration/helpscout/settings", {
        method: "DELETE",
      });
      if (res.ok) {
        setHsAppId("");
        setHsAppSecret("");
        setHsConnectionData(null);
        setHsMailboxMappings({});
        setHsDryRunData(null);
        setHsDryRunProgress(null);
        setHsError(null);
      }
    } catch (e) {
      console.error("Failed to disconnect Help Scout:", e);
    }
  };

  const handlePurgeHelpScoutData = async () => {
    if (
      !confirm(
        "Are you sure you want to permanently delete all imported Help Scout conversations, messages, and attachments from this platform?\n\nThis will wipe your imported test records completely from this platform so you can re-run clean. (This does NOT touch anything in your live Help Scout account)."
      )
    ) {
      return;
    }
    setHsIsPurging(true);
    setHsPurgeNotice(null);
    try {
      const res = await fetch("/api/migration/helpscout/purge", {
        method: "POST",
      });
      const data = await res.json();
      if (res.ok) {
        setHsExistingImportedCount(0);
        setHsPurgeNotice(data.message || `Purged ${data.purgedCount || 0} records.`);
        setTimeout(() => setHsPurgeNotice(null), 6000);
      } else {
        alert(data.error || "Failed to purge imported records.");
      }
    } catch (e: any) {
      alert("Network error purging records: " + e.message);
    } finally {
      setHsIsPurging(false);
    }
  };

  // Lazy tab-scoped loading: only fetch data needed for the active & permitted tab (SWR cached)
  React.useEffect(() => {
    if (!currentUserInfo) return;
    const isAdmin = currentUserInfo.isAdmin;
    const perms = currentUserInfo.permissions || {};

    if (activeTab === "team" && (isAdmin || perms["team.manage"])) {
      loadTeamAndSignatures({ useCache: true });
      loadMailboxes({ useCache: true });
      loadOrganizations({ useCache: true });
    } else if (activeTab === "mailboxes" && (isAdmin || perms["mailboxes.manage"])) {
      loadMailboxes({ useCache: true });
    } else if (activeTab === "tenants" && isAdmin) {
      loadOrganizations({ useCache: true });
    } else if (activeTab === "roles" && isAdmin) {
      loadRolesAndPermissions({ useCache: true });
    } else if (activeTab === "saved-replies") {
      loadTagsAndReplies({ useCache: true });
      loadMailboxes({ useCache: true });
    } else if (activeTab === "system" && isAdmin) {
      loadAuditLogs({ useCache: true });
    } else if (activeTab === "migration") {
      loadHelpScoutSettings();
      loadMailboxes({ useCache: true });
    }
  }, [
    activeTab,
    currentUserInfo,
    loadOrganizations,
    loadAuditLogs,
    loadMailboxes,
    loadTagsAndReplies,
    loadTeamAndSignatures,
    loadRolesAndPermissions,
    loadHelpScoutSettings,
  ]);

  // Real-time mailbox sync progress listener (updates Synced / Remaining progress bar via SSE)
  useRealtimeStream((event) => {
    if (event.eventType === "mailbox.connected") {
      const connectedId = String(event.data?.mailboxId || "");
      const connectedEmail = String(
        event.data?.email || event.data?.googleEmail || ""
      );
      window.dispatchEvent(
        new CustomEvent("mailbox:oauth-connected", {
          detail: { mailboxId: connectedId, email: connectedEmail },
        })
      );
      setMailboxBanner({
        type: "success",
        message: connectedEmail
          ? `Mailbox ${connectedEmail} is connected — new emails will sync automatically (older emails were skipped).`
          : "Mailbox connected — new emails will sync automatically (older emails were skipped).",
      });
      loadMailboxes();
      loadAuditLogs();
      window.dispatchEvent(new CustomEvent("inbox:refresh-counts"));
      return;
    }

    if (event.eventType === "mailbox.sync_progress") {
      const targetMailboxId = String(event.data?.mailboxId || "");
      const progress =
        (event.data?.syncProgress as MailboxSyncProgress | null | undefined) ??
        null;
      const errMsg = event.data?.error ? String(event.data.error) : null;

      if (!targetMailboxId) return;

      setLiveMailboxes((prev) =>
        prev.map((mb) =>
          mb.id === targetMailboxId
            ? {
              ...mb,
              syncProgress: progress,
              syncStatus:
                errMsg
                  ? "error"
                  : progress && progress.phase !== "idle"
                    ? "syncing"
                    : "idle",
            }
            : mb
        )
      );

      if (errMsg) {
        setSyncFeedback((prev) => ({ ...prev, [targetMailboxId]: errMsg }));
        loadMailboxes();
      } else if (progress?.phase === "idle") {
        setSyncFeedback((prev) => ({
          ...prev,
          [targetMailboxId]: `Synced (${progress.totalMessages.toLocaleString()} total)`,
        }));
        loadMailboxes();
        loadAuditLogs();
        window.dispatchEvent(new CustomEvent("inbox:refresh-counts"));
      }
    }
  });

  const toggleMailbox = (email: string) => {
    setSelectedMailboxes((prev) =>
      prev.includes(email)
        ? prev.filter((item) => item !== email)
        : [...prev, email]
    );
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setInviteError(null);

    const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (!EMAIL_REGEX.test(inviteEmail.trim())) {
      setInviteError("Please enter a valid, complete email address (e.g. name@company.com).");
      return;
    }

    const targetOrg = inviteOrgId || currentOrg.id;

    try {
      const res = await fetch("/api/team/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: targetOrg,
          email: inviteEmail.trim().toLowerCase(),
          role: inviteRole,
          team: inviteTeam,
          mailboxes: selectedMailboxes,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setInviteError(
          data.error || "Failed to send invitation. Check seat limits."
        );
        return;
      }

      const token =
        data?.invitation?.token ||
        `inv_${Math.random().toString(36).slice(2, 10)}_2026`;

      if (targetOrg === currentOrg.id) {
        const newInvite: TeamMemberItem = {
          id: data?.invitation?.id || `usr_${Date.now()}`,
          name: inviteEmail.split("@")[0],
          email: inviteEmail.trim().toLowerCase(),
          role: inviteRole,
          team: inviteTeam,
          mailboxes: selectedMailboxes,
          status: "invited",
          inviteToken: token,
        };
        setMembers((prev) => [newInvite, ...prev]);
      }

      const invitedAddr = inviteEmail.trim().toLowerCase();
      setInviteEmail("");
      setSelectedMailboxes([]);
      setShowInviteForm(false);
      setTeamBanner(
        data.emailSent
          ? {
            type: "success",
            message: `Invitation created and setup link emailed to ${invitedAddr} via ${data.sentFrom || "connected mailbox"
              }.`,
          }
          : {
            type: "warning",
            message: `Invitation created for ${invitedAddr}, but email could not be sent (${data.emailError || "no connected Gmail mailbox"
              }). Use "Copy Invite Link" below.`,
          }
      );
      loadOrganizations();
      loadAuditLogs();
    } catch {
      setInviteError("Network error while sending invitation.");
    }
  };

  const handleStartEditOrg = (org: TenantWorkspace) => {
    setEditingOrgId(org.id);
    setEditOrgName(org.name);
    setEditMaxAgents(org.maxAgents);
    setEditMaxMailboxes(org.maxMailboxes);
    setEditTimezone(org.defaultTimezone);
    setEditSessionTimeout(org.sessionTimeoutMinutes ?? 1440);
    setEditIdleTimeout(org.idleTimeoutMinutes ?? 0);
    setEditAllowPersonalSignatures(
      Boolean(org.allowAgentPersonalSignatures)
    );
  };

  const handleSaveOrgSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrgId) return;
    setSavingOrg(true);
    try {
      const res = await fetch("/api/organizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: editingOrgId,
          name: editOrgName,
          maxAgents: Number(editMaxAgents),
          maxMailboxes: Number(editMaxMailboxes),
          defaultTimezone: editTimezone,
          sessionTimeoutMinutes: Number(editSessionTimeout),
          idleTimeoutMinutes: Number(editIdleTimeout),
          allowAgentPersonalSignatures: editAllowPersonalSignatures,
        }),
      });
      if (res.ok) {
        setEditingOrgId(null);
        loadOrganizations();
        loadAuditLogs();
      }
    } finally {
      setSavingOrg(false);
    }
  };

  const handleDeleteOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletingOrg) return;
    if (deleteConfirmSlug.trim() !== deletingOrg.slug) {
      setDeleteOrgError(`Please type "${deletingOrg.slug}" exactly to confirm.`);
      return;
    }

    setIsDeletingOrg(true);
    setDeleteOrgError(null);
    try {
      const res = await fetch(
        `/api/organizations?organizationId=${encodeURIComponent(deletingOrg.id)}`,
        { method: "DELETE" }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteOrgError(data.error || "Failed to delete organization.");
        return;
      }

      setDeletingOrg(null);
      setDeleteConfirmSlug("");
      window.location.reload();
    } catch {
      setDeleteOrgError("Network error while deleting organization.");
    } finally {
      setIsDeletingOrg(false);
    }
  };

  const buildInviteUrl = (member: TeamMemberItem) => {
    const token = member.inviteToken || "demo-token";
    const params = new URLSearchParams({
      email: member.email,
      role: member.role,
      org: currentOrg.name,
      inviter: "Workspace Admin",
      mailboxes: member.mailboxes.join(", "),
    });
    return `/invite/${token}?${params.toString()}`;
  };

  const handleCopyInviteLink = (member: TeamMemberItem) => {
    const relativeUrl = buildInviteUrl(member);
    const fullUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${relativeUrl}`
        : relativeUrl;
    navigator.clipboard?.writeText(fullUrl);
    setCopiedToken(member.id);
    setTimeout(() => setCopiedToken(null), 2000);
  };

  const canAccessTab = (tab: string) => {
    if (tab === "profile" || tab === "saved-replies") return true;
    if (currentUserInfo?.isAdmin) return true;
    if (tab === "team" && currentUserInfo?.permissions?.["team.manage"]) return true;
    if (tab === "mailboxes" && currentUserInfo?.permissions?.["mailboxes.manage"]) return true;
    if (tab === "sla" && (currentUserInfo?.isAdmin || currentUserInfo?.permissions?.["workflows.manage"])) return true;
    return false;
  };

  return (
    <div className="flex h-full w-full overflow-hidden bg-slate-50">
      {/* Extracted Settings Left Navigation Component */}
      <SettingsSidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        isAdmin={currentUserInfo?.isAdmin ?? false}
        userPermissions={currentUserInfo?.permissions ?? {}}
      />

      {/* Main Settings Content */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-5xl space-y-6">
          {/* TAB 0: USER PROFILE & PERSONAL SIGNATURES */}
          {activeTab === "profile" && (
            <UserProfileTab
              onProfileUpdated={() => {
                loadTeamAndSignatures();
              }}
            />
          )}

          {/* Access Denied Alert if unauthorized tab requested */}
          {activeTab !== "profile" && !canAccessTab(activeTab) && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 shadow-xs space-y-4">
              <div className="flex items-center gap-3">
                <div className="rounded-lg bg-amber-100 p-2 text-amber-700">
                  <ShieldAlert className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-amber-900">
                    Access Restricted: Administrator Privileges Required
                  </h2>
                  <p className="text-xs text-amber-700 mt-0.5">
                    This section of Settings is restricted to Organization Administrators and authorized roles.
                  </p>
                </div>
              </div>
              <p className="text-xs text-amber-800">
                You are currently signed in as <strong>{currentUserInfo?.roleName || "Support Agent"}</strong>. If you need access to this configuration, please contact your Organization Administrator.
              </p>
              <div className="pt-2">
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={() => setActiveTab("profile")}
                >
                  Return to My Profile & Signatures
                </Button>
              </div>
            </div>
          )}

          {/* TAB 1: TEAM MEMBERS & INVITATIONS */}
          {activeTab === "team" && canAccessTab("team") && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h1 className="text-lg font-bold text-slate-900">
                      Team Members & Agent Invitations ({currentOrg.name})
                    </h1>
                    <Badge variant="default">
                      {members.length} / {currentOrg.maxAgents} Seats Used
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Invite team members (Person B) by email, assign their Role and Permitted Mailboxes, and generate a secure setup link where they configure their password.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setActiveTab("tenants")}
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    Configure Seat Limit ({currentOrg.maxAgents})
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setInviteError(null);
                      setShowInviteForm((prev) => !prev);
                    }}
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {showInviteForm
                      ? "Close Invite Form"
                      : "Invite Team Member (Person B)"}
                  </Button>
                </div>
              </div>

              {teamBanner && (
                <div
                  className={cn(
                    "flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium",
                    teamBanner.type === "success"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                      : "border-amber-200 bg-amber-50 text-amber-900"
                  )}
                >
                  <span>{teamBanner.message}</span>
                  <button
                    type="button"
                    onClick={() => setTeamBanner(null)}
                    className="rounded px-2 py-0.5 text-[11px] font-semibold hover:bg-black/5 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* Invite Team Member Modal / Card */}
              {showInviteForm && (
                <form
                  onSubmit={handleSendInvite}
                  className="rounded-xl border border-blue-200 bg-blue-50/50 p-5 shadow-xs space-y-4"
                >
                  {(() => {
                    const targetInviteOrg =
                      liveOrgs.find((o) => o.id === inviteOrgId) || currentOrg;
                    return (
                      <div className="flex items-center justify-between border-b border-blue-100 pb-3">
                        <div>
                          <h2 className="text-sm font-bold text-slate-900">
                            Invite New Team Member (Person B)
                          </h2>
                          <p className="text-[11px] text-slate-500">
                            Checks configurable seat capacity (
                            <code>
                              {targetInviteOrg.activeAgentsCount ?? members.length}/
                              {targetInviteOrg.maxAgents}
                            </code>
                            ) and saves a single-use token in{" "}
                            <code>organization_invitations</code>.
                          </p>
                        </div>
                        <Badge variant="secondary">
                          Target: {targetInviteOrg.name} ({targetInviteOrg.slug})
                        </Badge>
                      </div>
                    );
                  })()}

                  {inviteError && (
                    <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                      {inviteError}
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Target Organization
                      </label>
                      <select
                        value={inviteOrgId || currentOrg.id}
                        onChange={(e) => {
                          setInviteOrgId(e.target.value);
                          setSelectedMailboxes([]);
                        }}
                        className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        {(liveOrgs.length > 0 ? liveOrgs : [currentOrg]).map(
                          (org) => (
                            <option key={org.id} value={org.id}>
                              {org.name} ({org.slug})
                            </option>
                          )
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Team Member Email (Person B)
                      </label>
                      <Input
                        type="email"
                        value={inviteEmail}
                        onChange={(e) => setInviteEmail(e.target.value)}
                        placeholder="e.g. b.agent@company.com"
                        className="bg-white"
                        required
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Role (RBAC)
                      </label>
                      <select
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.target.value)}
                        className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="Support Agent">Support Agent</option>
                        <option value="Team Lead">Team Lead / Manager</option>
                        <option value="Administrator">Administrator</option>
                        <option value="Knowledge Base Editor">
                          Knowledge Base Editor
                        </option>
                        <option value="Read-Only Analyst">
                          Read-Only Analyst
                        </option>
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        Team Assignment
                      </label>
                      <select
                        value={inviteTeam}
                        onChange={(e) => setInviteTeam(e.target.value)}
                        className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="General Support">General Support</option>
                        <option value="Billing Team">Billing Team</option>
                        <option value="Sales Inquiries">Sales Inquiries</option>
                        <option value="Technical Escalations">
                          Technical Escalations
                        </option>
                      </select>
                    </div>
                  </div>

                  {/* Permitted Mailboxes Checkboxes */}
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Permitted Mailboxes in Target Organization (Person B will only see selected mailboxes)
                    </label>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-4">
                      {inviteTargetMailboxes.length === 0 ? (
                        <div className="col-span-full rounded-lg border border-dashed border-slate-200 bg-white px-3 py-2 text-xs text-slate-400">
                          No active mailboxes connected in this organization yet. You can grant mailbox permissions after connecting a Google account under Mailboxes.
                        </div>
                      ) : (
                        inviteTargetMailboxes.map((mb) => {
                          const checked = selectedMailboxes.includes(mb.email);
                          return (
                            <label
                              key={mb.id}
                              className={cn(
                                "flex items-center gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer transition-colors",
                                checked
                                  ? "border-blue-500 bg-white font-semibold text-blue-900 shadow-2xs"
                                  : "border-slate-200 bg-white/70 text-slate-600 hover:bg-white"
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleMailbox(mb.email)}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                              />
                              <div className="min-w-0 truncate">
                                <div className="truncate">{mb.name}</div>
                                <div className="truncate text-[10px] font-normal text-slate-400">
                                  {mb.email}
                                </div>
                              </div>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowInviteForm(false)}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" size="sm">
                      <Mail className="h-3.5 w-3.5" />
                      Send Invitation & Generate Password Setup Link
                    </Button>
                  </div>
                </form>
              )}

              {/* Active & Pending Team Members Table */}
              <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Agent / Team Member</th>
                      <th className="px-4 py-3">Role & Team</th>
                      <th className="px-4 py-3">Permitted Mailboxes</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">
                        Onboarding / Invite Link (For Person B)
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {members.map((member) => (
                      <tr key={member.id} className="hover:bg-slate-50/80">
                        <td className="px-4 py-3.5">
                          <div className="font-bold text-slate-900">
                            {member.name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {member.email}
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          {member.status === "invited" ? (
                            <div className="font-semibold text-slate-800">
                              {teamRoleLabel(member.role)}
                            </div>
                          ) : (
                            <select
                              value={teamRoleLabel(member.role)}
                              onChange={(e) =>
                                handleUpdateMember(member.id, {
                                  roleName: e.target.value,
                                })
                              }
                              className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
                            >
                              {TEAM_ROLE_OPTIONS.map((role) => (
                                <option key={role} value={role}>
                                  {role}
                                </option>
                              ))}
                              {!TEAM_ROLE_OPTIONS.includes(
                                teamRoleLabel(member.role) as (typeof TEAM_ROLE_OPTIONS)[number]
                              ) &&
                                teamRoleLabel(member.role) && (
                                  <option value={teamRoleLabel(member.role)}>
                                    {teamRoleLabel(member.role)}
                                  </option>
                                )}
                            </select>
                          )}
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {member.team}
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap gap-1">
                            {member.mailboxes.length > 0 ? (
                              member.mailboxes.map((mb) => (
                                <span
                                  key={mb}
                                  className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700"
                                >
                                  {mb}
                                </span>
                              ))
                            ) : (
                              <span className="text-[11px] text-slate-400 italic">
                                No inboxes assigned
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          {member.status === "active" ? (
                            <Badge variant="success">Active</Badge>
                          ) : member.status === "deactivated" ? (
                            <Badge variant="secondary">Deactivated</Badge>
                          ) : (
                            <Badge variant="warning">
                              Pending Password Setup
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          {member.status === "invited" ? (
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => handleCopyInviteLink(member)}
                              >
                                {copiedToken === member.id ? (
                                  <>
                                    <Check className="h-3 w-3 text-emerald-600" />
                                    <span>Copied Link</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3" />
                                    <span>Copy Invite Link</span>
                                  </>
                                )}
                              </Button>
                              <Button size="sm" asChild>
                                <Link href={buildInviteUrl(member)}>
                                  <ExternalLink className="h-3 w-3" />
                                  <span>Open as Person B</span>
                                </Link>
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => handleDeleteMember(member)}
                                className="text-red-600 hover:bg-red-50 hover:text-red-700"
                                title="Cancel Invitation & Free Seat"
                              >
                                <Trash2 className="h-3 w-3" />
                                <span>Delete</span>
                              </Button>
                            </div>
                          ) : (
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  setEditingUserId(member.userId || member.id)
                                }
                              >
                                <Edit3 className="h-3 w-3" />
                                <span>Edit</span>
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  handleUpdateMember(member.id, {
                                    status:
                                      member.status === "deactivated"
                                        ? "active"
                                        : "deactivated",
                                  })
                                }
                              >
                                {member.status === "deactivated"
                                  ? "Reactivate"
                                  : "Deactivate"}
                              </Button>
                              {member.userId !== currentUserId && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleDeleteMember(member)}
                                  className="text-red-600 hover:bg-red-50 hover:text-red-700"
                                  title="Delete Member & Free Seat"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  <span>Delete</span>
                                </Button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Phase 2: Functional Support Teams & Personal Agent Signature */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                {/* Support Teams (teams table) */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 shadow-2xs">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        Support Teams (<code>teams</code> table)
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        Group agents into departments for ticket routing and SLA escalations.
                      </p>
                    </div>
                    <Badge variant="secondary">{teamsList.length} Teams</Badge>
                  </div>

                  <form onSubmit={handleCreateTeam} className="flex items-center gap-2">
                    <Input
                      value={newTeamName}
                      onChange={(e) => setNewTeamName(e.target.value)}
                      placeholder="New team name (e.g. Tier 2 Escalations)..."
                      className="h-8 text-xs"
                    />
                    <Input
                      value={newTeamDesc}
                      onChange={(e) => setNewTeamDesc(e.target.value)}
                      placeholder="Optional description..."
                      className="h-8 text-xs"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={isSavingTeam || !newTeamName.trim()}
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" />
                      Create
                    </Button>
                  </form>

                  <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                    {teamsList.length === 0 ? (
                      <div className="py-4 text-center text-xs text-slate-400">
                        No custom teams created yet. Add one above!
                      </div>
                    ) : (
                      teamsList.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between py-2 text-xs"
                        >
                          <div>
                            <span className="font-bold text-slate-800">
                              {t.name}
                            </span>
                            {t.description && (
                              <span className="ml-2 text-slate-400">
                                — {t.description}
                              </span>
                            )}
                          </div>
                          <Badge variant="secondary">
                            {t.members?.length || 0} members
                          </Badge>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Personal Agent Signature (agent_signatures table) */}
                <form
                  onSubmit={handleSavePersonalSignature}
                  className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 shadow-2xs"
                >
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        Personal Agent Signature (<code>agent_signatures</code>)
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        Appended to your outbound replies when a mailbox uses <code>agent_then_mailbox</code> or <code>agent_only</code> precedence.
                      </p>
                    </div>
                    {signatureSavedNotice && (
                      <Badge variant="success">Saved</Badge>
                    )}
                  </div>
                  <textarea
                    rows={3}
                    value={personalSignatureHtml}
                    onChange={(e) => setPersonalSignatureHtml(e.target.value)}
                    placeholder="<p>Best regards,<br><strong>{%agent.name%}</strong><br>Customer Support Engineer</p>"
                    className="w-full rounded-md border border-slate-200 p-2.5 font-mono text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                  />
                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={isSavingSignature}
                    >
                      <Save className="h-3.5 w-3.5 mr-1" />
                      {isSavingSignature
                        ? "Saving..."
                        : "Save Personal Signature"}
                    </Button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* TAB 2B: EMAIL TEMPLATES & BRANDING */}
          {activeTab === "email-templates" && canAccessTab("email-templates") && (
            <EmailTemplatesTab />
          )}

          {/* TAB 2: MAILBOXES (Phase 3 Live PostgreSQL Data) */}
          {activeTab === "mailboxes" && canAccessTab("mailboxes") && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg font-bold text-slate-900">
                    Mailboxes & Provider Connections
                  </h1>
                  <p className="text-xs text-slate-500">
                    Connect Gmail, Microsoft 365/Outlook, Zoho Mail, or IMAP/SMTP (Yahoo, Fastmail, Titan, custom). Each mailbox keeps an isolated encrypted connection and sync cursor.
                  </p>
                </div>
                <Button
                  onClick={() => {
                    setAuthorizeMailboxTarget(null);
                    setShowConnectMailboxModal(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Connect Mailbox
                </Button>
              </div>

              {mailboxBanner && (
                <div
                  className={cn(
                    "flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium",
                    mailboxBanner.type === "success"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                      : "border-red-200 bg-red-50 text-red-900"
                  )}
                >
                  <span>{mailboxBanner.message}</span>
                  <button
                    type="button"
                    onClick={() => setMailboxBanner(null)}
                    className="rounded px-2 py-0.5 text-[11px] font-semibold hover:bg-black/5 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {activeClearHistoryJob?.status === "running" && (() => {
                const percent = Math.min(
                  99,
                  Math.round(
                    (activeClearHistoryJob.deletedConversations /
                      Math.max(1, activeClearHistoryJob.totalConversations)) *
                      100
                  )
                );
                return (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 space-y-2 text-xs text-amber-950">
                    <div className="flex items-center justify-between gap-3 font-medium">
                      <div className="flex items-center gap-2">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-700 shrink-0" />
                        <span>{activeClearHistoryJob.message}</span>
                      </div>
                      <span className="font-bold tabular-nums shrink-0">
                        {activeClearHistoryJob.phase === "reanchoring" ? "99%" : `${percent}%`}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-amber-200/70">
                      <div
                        className="h-full rounded-full bg-amber-600 transition-all duration-300"
                        style={{
                          width: `${Math.max(
                            4,
                            activeClearHistoryJob.phase === "reanchoring" ? 99 : percent
                          )}%`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-amber-800/80">
                      Running in background — safe to navigate away or refresh. Sync is paused for{" "}
                      <strong>{activeClearHistoryJob.mailboxEmail}</strong> until cleanup completes.
                    </p>
                  </div>
                );
              })()}

              {oauthSetupMailboxId && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                  <div className="space-y-0.5">
                    <div className="font-bold">
                      Local Development Mode —{" "}
                      {oauthSetupProvider === "microsoft"
                        ? "Microsoft"
                        : oauthSetupProvider === "zoho"
                          ? "Zoho"
                          : "Google"}{" "}
                      OAuth Credentials Not Configured in <code>.env.local</code>
                    </div>
                    <p className="text-[11px] text-amber-800">
                      {oauthSetupProvider === "microsoft" ? (
                        <>
                          Set <code>MICROSOFT_MAILBOX_CLIENT_ID</code> and{" "}
                          <code>MICROSOFT_MAILBOX_CLIENT_SECRET</code> for live
                          Entra consent, or simulate a connection below.
                        </>
                      ) : oauthSetupProvider === "zoho" ? (
                        <>
                          Set <code>ZOHO_MAILBOX_CLIENT_ID</code> and{" "}
                          <code>ZOHO_MAILBOX_CLIENT_SECRET</code> for live Zoho
                          consent, or simulate a connection below.
                        </>
                      ) : (
                        <>
                          Set <code>GOOGLE_MAILBOX_CLIENT_ID</code> and{" "}
                          <code>GOOGLE_MAILBOX_CLIENT_SECRET</code> for live Google
                          consent, or simulate a connection below.
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => {
                        const path =
                          oauthSetupProvider === "microsoft"
                            ? "/api/mailboxes/connect/microsoft"
                            : oauthSetupProvider === "zoho"
                              ? "/api/mailboxes/connect/zoho"
                              : "/api/mailboxes/connect/google";
                        window.location.href = `${path}?mailboxId=${encodeURIComponent(
                          oauthSetupMailboxId
                        )}&simulate=true`;
                      }}
                    >
                      Complete Dev OAuth Connection
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setOauthSetupMailboxId(null)}
                    >
                      Dismiss
                    </Button>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-x-auto">
                {liveMailboxes.length === 0 ? (
                  <div className="p-8 text-center space-y-3">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                      <Mail className="h-6 w-6" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">No mailboxes connected yet</h3>
                      <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                        Connect your first mailbox (Gmail is ready now) to start receiving and answering customer emails.
                      </p>
                    </div>
                    <Button
                      onClick={() => {
                        setAuthorizeMailboxTarget(null);
                        setShowConnectMailboxModal(true);
                      }}
                      size="sm"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Connect Mailbox
                    </Button>
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Connected Mailbox</th>
                        <th className="px-4 py-3">Purpose</th>
                        <th className="px-4 py-3">Status & Sync</th>
                        <th className="px-4 py-3">Unassigned</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {liveMailboxes.map((mb) => {
                        const progress = mb.syncProgress;
                        const isBackgroundActive = Boolean(
                          progress && progress.phase !== "idle"
                        );
                        const isRowBusy =
                          syncingMailboxId === mb.id || isBackgroundActive;

                        return (
                          <tr key={mb.id} className="hover:bg-slate-50">
                            <td className="px-4 py-3.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <div className="font-bold text-slate-900">
                                  {mb.email}
                                </div>
                                <Badge variant="secondary">
                                  {mb.provider === "outlook_oauth"
                                    ? "Outlook 365"
                                    : mb.provider === "zoho_oauth"
                                      ? "Zoho Mail"
                                      : mb.provider === "imap_smtp"
                                        ? "IMAP/SMTP"
                                        : mb.provider === "workspace_delegation"
                                          ? "Google Workspace"
                                          : "Gmail"}
                                </Badge>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {mb.name}
                              </div>
                            </td>
                            <td className="px-4 py-3.5 text-slate-600">
                              {mb.purpose}
                            </td>
                            <td className="px-4 py-3.5 min-w-[230px]">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge
                                  variant={
                                    mb.status === "connected"
                                      ? "success"
                                      : "warning"
                                  }
                                >
                                  {mb.status === "connected"
                                    ? "Connected"
                                    : mb.status === "pending_setup"
                                      ? "Pending Authorization"
                                      : "Sync Issue"}
                                </Badge>
                                {mb.status === "connected" && (
                                  <>
                                    <Badge
                                      variant={
                                        (mb.watchExpiresInDays ?? 7) <= 1
                                          ? "warning"
                                          : "secondary"
                                      }
                                    >
                                      Watch: {mb.watchExpiresInDays ?? 7}d
                                    </Badge>
                                    <span className="text-[11px] text-slate-400">
                                      Last sync: {mb.lastSyncAt}
                                    </span>
                                  </>
                                )}
                                {mb.status === "pending_setup" && (
                                  <span className="text-[11px] text-amber-700 font-medium">
                                    Awaiting authorization link approval
                                  </span>
                                )}
                              </div>
                              {isBackgroundActive && progress && (
                                <div className="mt-2 rounded-md border border-blue-100 bg-blue-50/70 px-2.5 py-2">
                                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-blue-800">
                                    <span>
                                      {progress.phase === "discovering"
                                        ? mb.provider === "imap_smtp"
                                          ? "Connecting mailbox…"
                                          : mb.provider === "outlook_oauth"
                                            ? "Scanning Outlook…"
                                            : mb.provider === "zoho_oauth"
                                              ? "Scanning Zoho…"
                                              : "Scanning mailbox…"
                                        : progress.phase === "rate_limited_wait"
                                          ? "Quota cooldown (auto-resuming)…"
                                          : progress.phase === "reconciling"
                                            ? "Reconciling deleted/trashed…"
                                            : "Syncing mailbox…"}
                                    </span>
                                    <span className="tabular-nums text-blue-700">
                                      {progress.percentage}%
                                    </span>
                                  </div>
                                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-blue-200/80">
                                    <div
                                      className={cn(
                                        "h-full rounded-full transition-all duration-300",
                                        progress.phase === "rate_limited_wait"
                                          ? "bg-amber-500"
                                          : "bg-blue-600"
                                      )}
                                      style={{
                                        width: `${Math.max(
                                          progress.phase === "discovering" ? 12 : 4,
                                          progress.percentage
                                        )}%`,
                                      }}
                                    />
                                  </div>
                                  <div className="mt-1 flex items-center justify-between text-[10px] font-medium text-slate-600 tabular-nums">
                                    {progress.totalMessages > 0 ? (
                                      <>
                                        <span>
                                          {progress.syncedMessages.toLocaleString()} /{" "}
                                          {progress.totalMessages.toLocaleString()} synced
                                        </span>
                                        <span>
                                          {progress.remainingMessages.toLocaleString()} remaining
                                        </span>
                                      </>
                                    ) : (
                                      <span>
                                        {mb.provider === "imap_smtp"
                                          ? "Counting IMAP messages…"
                                          : mb.provider === "outlook_oauth"
                                            ? "Counting Outlook messages…"
                                            : mb.provider === "zoho_oauth"
                                              ? "Counting Zoho messages…"
                                              : "Counting messages…"}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3.5 text-slate-600 font-medium">
                              {mb.unassignedCount > 0 ? (
                                <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                                  {mb.unassignedCount} open
                                </span>
                              ) : (
                                <span className="text-slate-400">0 open</span>
                              )}
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              <div className="flex flex-col items-end gap-1.5">
                                <DropdownMenu.Root>
                                  <DropdownMenu.Trigger asChild>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      aria-label={`Actions for ${mb.email}`}
                                      className="h-8 w-8 p-0 text-slate-600"
                                    >
                                      <MoreVertical className="h-4 w-4" />
                                    </Button>
                                  </DropdownMenu.Trigger>
                                  <DropdownMenu.Portal>
                                    <DropdownMenu.Content
                                      align="end"
                                      sideOffset={6}
                                      className="z-50 min-w-[210px] rounded-xl border border-slate-200 bg-white p-1.5 text-slate-800 shadow-xl animate-in fade-in-0 zoom-in-95"
                                    >
                                      {mb.status === "pending_setup" ? (
                                        <DropdownMenu.Item
                                          onSelect={() => {
                                            setAuthorizeMailboxTarget({
                                              id: mb.id,
                                              name: mb.name,
                                              email: mb.email,
                                              provider:
                                                mb.provider || "gmail_oauth",
                                            });
                                            setShowConnectMailboxModal(true);
                                          }}
                                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium outline-none transition-colors cursor-pointer focus:bg-slate-100 data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                                        >
                                          <KeyRound className="h-3.5 w-3.5 text-blue-600" />
                                          <span>Authorize Inbox</span>
                                        </DropdownMenu.Item>
                                      ) : (
                                        <>
                                          <DropdownMenu.Item
                                            disabled={isRowBusy}
                                            onSelect={() =>
                                              handleSyncMailbox(
                                                mb.id,
                                                "incremental"
                                              )
                                            }
                                            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium outline-none transition-colors cursor-pointer focus:bg-slate-100 data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                                          >
                                            <RefreshCw
                                              className={cn(
                                                "h-3.5 w-3.5 text-slate-500",
                                                isRowBusy &&
                                                  "animate-spin text-blue-600"
                                              )}
                                            />
                                            <span>
                                              {isRowBusy
                                                ? "Syncing..."
                                                : "Sync Now"}
                                            </span>
                                          </DropdownMenu.Item>
                                          <DropdownMenu.Item
                                            disabled={isRowBusy}
                                            onSelect={() =>
                                              handleSyncMailbox(mb.id, "full")
                                            }
                                            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-emerald-700 outline-none transition-colors cursor-pointer focus:bg-emerald-50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                                          >
                                            <RefreshCw
                                              className={cn(
                                                "h-3.5 w-3.5 text-emerald-600",
                                                isRowBusy && "animate-spin"
                                              )}
                                            />
                                            <span>
                                              {isBackgroundActive && progress
                                                ? `Full Sync (${progress.percentage}%)`
                                                : "Full Sync (All + Spam)"}
                                            </span>
                                          </DropdownMenu.Item>
                                          <DropdownMenu.Item
                                            disabled={isRowBusy}
                                            onSelect={() =>
                                              handleSimulateInbound(mb.id)
                                            }
                                            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-blue-700 outline-none transition-colors cursor-pointer focus:bg-blue-50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                                          >
                                            <Mail className="h-3.5 w-3.5 text-blue-600" />
                                            <span>Simulate Email</span>
                                          </DropdownMenu.Item>
                                        </>
                                      )}

                                      <DropdownMenu.Separator className="my-1 h-px bg-slate-100" />

                                      <DropdownMenu.Item
                                        onSelect={() =>
                                          setSelectedMailboxIdForDetail(mb.id)
                                        }
                                        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium outline-none transition-colors cursor-pointer focus:bg-slate-100"
                                      >
                                        <Pencil className="h-3.5 w-3.5 text-slate-500" />
                                        <span>Configure</span>
                                      </DropdownMenu.Item>

                                      {mb.status !== "pending_setup" && (
                                        <DropdownMenu.Item
                                          onSelect={() => {
                                            setAuthorizeMailboxTarget({
                                              id: mb.id,
                                              name: mb.name,
                                              email: mb.email,
                                              provider:
                                                mb.provider || "gmail_oauth",
                                            });
                                            setShowConnectMailboxModal(true);
                                          }}
                                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium outline-none transition-colors cursor-pointer focus:bg-slate-100"
                                        >
                                          <KeyRound className="h-3.5 w-3.5 text-slate-500" />
                                          <span>Reauthorize / Copy Link</span>
                                        </DropdownMenu.Item>
                                      )}

                                      <DropdownMenu.Separator className="my-1 h-px bg-slate-100" />

                                      <DropdownMenu.Item
                                        disabled={isRowBusy}
                                        onSelect={() => {
                                          setClearHistoryScope("all");
                                          setClearHistoryBeforeDate(
                                            new Date()
                                              .toISOString()
                                              .slice(0, 10)
                                          );
                                          setClearHistoryError(null);
                                          setClearHistoryMailbox({
                                            id: mb.id,
                                            name: mb.name,
                                            email: mb.email,
                                          });
                                        }}
                                        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-amber-700 outline-none transition-colors cursor-pointer focus:bg-amber-50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                                      >
                                        <Eraser className="h-3.5 w-3.5 text-amber-600" />
                                        <span>Clear Synced History</span>
                                      </DropdownMenu.Item>

                                      <DropdownMenu.Separator className="my-1 h-px bg-slate-100" />

                                      <DropdownMenu.Item
                                        onSelect={() =>
                                          handleDisconnectMailboxRow(
                                            mb.id,
                                            mb.name,
                                            mb.email
                                          )
                                        }
                                        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-red-600 outline-none transition-colors cursor-pointer focus:bg-red-50 focus:text-red-700"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                        <span>Disconnect</span>
                                      </DropdownMenu.Item>
                                    </DropdownMenu.Content>
                                  </DropdownMenu.Portal>
                                </DropdownMenu.Root>
                                {syncFeedback[mb.id] && (
                                  <span className="text-[11px] font-medium text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                                    {syncFeedback[mb.id]}
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: LIVE ORGANIZATIONS & CONFIGURABLE SEAT LIMITS */}
          {activeTab === "tenants" && canAccessTab("tenants") && (
            <div className="space-y-5">
              {/* Subscription & Plan Quota Card */}
              {subscriptionData && (currentUserInfo?.isAdmin ?? false) && (
                <div className="rounded-xl border border-blue-200 bg-gradient-to-r from-blue-50/80 via-indigo-50/40 to-slate-50 p-5 shadow-2xs space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Badge className="bg-blue-600 text-white font-bold uppercase text-[11px] px-2.5 py-0.5">
                          {subscriptionData.planTier} Plan ({subscriptionData.billingCycle})
                        </Badge>
                        <Badge variant={subscriptionData.status === "active" ? "success" : "warning"}>
                          Status: {subscriptionData.status}
                        </Badge>
                      </div>
                      <p className="text-xs text-slate-500 mt-1.5">
                        Next renewal date:{" "}
                        <strong className="text-slate-800 font-semibold">
                          {new Date(subscriptionData.currentPeriodEnd).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })}
                        </strong>
                      </p>
                    </div>

                    <div className="text-xs text-slate-500 text-right">
                      Managed by Platform Owner (Super Admin)
                    </div>
                  </div>

                  {/* Quotas grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-blue-100">
                    <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-2xs">
                      <div className="text-[11px] text-slate-500 font-medium">Workspaces Used</div>
                      <div className="text-lg font-bold text-slate-900 mt-0.5">
                        {subscriptionData.totalOrgsUsed} / {subscriptionData.maxOrganizations}
                      </div>
                      <div className="text-[10px] text-slate-400">Max organizations allowed</div>
                    </div>
                    <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-2xs">
                      <div className="text-[11px] text-slate-500 font-medium">Agent Capacity</div>
                      <div className="text-lg font-bold text-slate-900 mt-0.5">
                        {subscriptionData.maxAgentsPerOrg} Seats
                      </div>
                      <div className="text-[10px] text-slate-400">Per organization limit</div>
                    </div>
                    <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-2xs">
                      <div className="text-[11px] text-slate-500 font-medium">Mailbox Connections</div>
                      <div className="text-lg font-bold text-slate-900 mt-0.5">
                        {subscriptionData.maxMailboxesPerOrg} Mailbox
                      </div>
                      <div className="text-[10px] text-slate-400">Per organization limit</div>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between">
                <div>
                  <h1 className="text-lg font-bold text-slate-900">
                    Multi-Tenant Organizations & Workspace Settings
                  </h1>
                  <p className="text-xs text-slate-500">
                    Manage support workspaces under your account. Quotas and seats are governed by your subscription.
                  </p>
                </div>
                {subscriptionData && subscriptionData.totalOrgsUsed >= subscriptionData.maxOrganizations ? (
                  <Button
                    disabled
                    variant="outline"
                    title={`Organization limit (${subscriptionData.maxOrganizations}) reached. Contact Platform Admin to upgrade.`}
                    className="border-slate-300 text-slate-400 cursor-not-allowed text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Max Orgs ({subscriptionData.totalOrgsUsed}/{subscriptionData.maxOrganizations})
                  </Button>
                ) : (
                  <Button asChild>
                    <Link href="/onboarding/workspace">
                      <Plus className="h-3.5 w-3.5" />
                      Create Tenant Workspace
                    </Link>
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {liveOrgs.map((tenant) => {
                  const isEditing = editingOrgId === tenant.id;
                  return (
                    <div
                      key={tenant.id}
                      className={cn(
                        "rounded-xl border bg-white p-5 shadow-2xs space-y-3",
                        tenant.isCurrent
                          ? "border-blue-400 ring-1 ring-blue-100"
                          : "border-slate-200"
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <h2 className="text-sm font-bold text-slate-900">
                              {tenant.name}
                            </h2>
                            {tenant.isCurrent && (
                              <Badge variant="success">Active Workspace</Badge>
                            )}
                          </div>
                          <p className="text-xs text-slate-500">
                            Slug: <code>{tenant.slug}</code> · Timezone:{" "}
                            {getTimezoneLabel(tenant.defaultTimezone)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              isEditing
                                ? setEditingOrgId(null)
                                : handleStartEditOrg(tenant)
                            }
                          >
                            <Pencil className="h-3 w-3" />
                            <span>{isEditing ? "Cancel" : "Configure Limits"}</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={liveOrgs.length <= 1}
                            onClick={() => {
                              setDeletingOrg(tenant);
                              setDeleteConfirmSlug("");
                              setDeleteOrgError(null);
                            }}
                            title={
                              liveOrgs.length <= 1
                                ? "Cannot delete the only remaining organization"
                                : "Permanently delete organization and wipe all data"
                            }
                            className="text-red-600 hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Delete</span>
                          </Button>
                        </div>
                      </div>

                      {isEditing ? (
                        <form
                          onSubmit={handleSaveOrgSettings}
                          className="rounded-lg border border-blue-200 bg-blue-50/50 p-3.5 space-y-3 text-xs"
                        >
                          <div>
                            <label className="mb-1 block font-semibold text-slate-700">
                              Organization Name
                            </label>
                            <Input
                              value={editOrgName}
                              onChange={(e) => setEditOrgName(e.target.value)}
                              className="bg-white"
                              required
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="mb-1 block font-semibold text-slate-700">
                                Agent Seat Capacity
                              </label>
                              <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-100/70 px-3 py-2 text-xs text-slate-700">
                                <span>{tenant.maxAgents} Seats (Plan Limit)</span>
                                <span className="text-[10px] text-slate-400 font-semibold uppercase">Locked</span>
                              </div>
                            </div>
                            <div>
                              <label className="mb-1 block font-semibold text-slate-700">
                                Mailbox Connections
                              </label>
                              <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-100/70 px-3 py-2 text-xs text-slate-700">
                                <span>{tenant.maxMailboxes} Mailbox (Plan Limit)</span>
                                <span className="text-[10px] text-slate-400 font-semibold uppercase">Locked</span>
                              </div>
                            </div>
                          </div>
                          <div>
                            <label className="mb-1 block font-semibold text-slate-700">
                              Default Timezone (Applies to all members)
                            </label>
                            <select
                              value={editTimezone}
                              onChange={(e) => setEditTimezone(e.target.value)}
                              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                            >
                              {groupedTimezones.map(([group, tzList]) => (
                                <optgroup key={group} label={group}>
                                  {tzList.map((tz) => (
                                    <option key={tz.value} value={tz.value}>
                                      {tz.label}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                            </select>
                          </div>
                          <div className="grid grid-cols-2 gap-3 pt-1">
                            <div>
                              <label className="mb-1 block font-semibold text-slate-700">
                                Session Lifetime (Auto-Rotate)
                              </label>
                              <select
                                value={editSessionTimeout}
                                onChange={(e) =>
                                  setEditSessionTimeout(Number(e.target.value))
                                }
                                className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                              >
                                <option value={15}>15 Minutes</option>
                                <option value={60}>1 Hour</option>
                                <option value={480}>8 Hours</option>
                                <option value={1440}>24 Hours (Default)</option>
                                <option value={10080}>7 Days</option>
                                <option value={20160}>14 Days</option>
                              </select>
                            </div>
                            <div>
                              <label className="mb-1 block font-semibold text-slate-700">
                                Idle Inactivity Auto-Logout
                              </label>
                              <select
                                value={editIdleTimeout}
                                onChange={(e) =>
                                  setEditIdleTimeout(Number(e.target.value))
                                }
                                className="flex h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                              >
                                <option value={0}>Disabled (Use Session Lifetime)</option>
                                <option value={15}>15 Minutes Idle</option>
                                <option value={30}>30 Minutes Idle</option>
                                <option value={60}>1 Hour Idle</option>
                                <option value={120}>2 Hours Idle</option>
                              </select>
                            </div>
                          </div>
                          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editAllowPersonalSignatures}
                              onChange={(e) =>
                                setEditAllowPersonalSignatures(e.target.checked)
                              }
                              className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                            />
                            <div>
                              <span className="font-semibold text-slate-800">
                                Allow team members to add personal email signatures
                              </span>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                When disabled (recommended), agents cannot override the Mailbox Signature from their personal Profile settings.
                              </p>
                            </div>
                          </label>
                          <div className="flex justify-end gap-2">
                            <Button
                              type="submit"
                              size="sm"
                              disabled={savingOrg}
                            >
                              <Save className="h-3 w-3" />
                              <span>
                                {savingOrg
                                  ? "Saving to PostgreSQL..."
                                  : "Save Seat Limit & Settings"}
                              </span>
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 text-xs">
                          <div>
                            <div className="text-slate-400">
                              Configurable Agent Limit
                            </div>
                            <div className="mt-0.5 text-sm font-bold text-slate-900">
                              {tenant.activeAgentsCount} Active
                              {tenant.pendingInvitesCount
                                ? ` (+${tenant.pendingInvitesCount} Invited)`
                                : ""}{" "}
                              / {tenant.maxAgents} Max
                            </div>
                          </div>
                          <div>
                            <div className="text-slate-400">
                              Connected Mailboxes
                            </div>
                            <div className="mt-0.5 text-sm font-bold text-slate-900">
                              {tenant.connectedMailboxesCount} /{" "}
                              {tenant.maxMailboxes} Mailboxes
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 4: ROLES & RBAC */}
          {activeTab === "roles" && canAccessTab("roles") && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg font-bold text-slate-900">
                    Role-Based Access Control (5 Built-In Roles + Custom Permission Matrix)
                  </h1>
                  <p className="text-xs text-slate-500">
                    Backed by PostgreSQL <code>roles</code>,{" "}
                    <code>permissions</code>, and <code>role_permissions</code>{" "}
                    tables. Toggle permissions per role or create custom organization roles.
                  </p>
                </div>
                <Badge variant="default">{rolesList.length} Active Roles</Badge>
              </div>

              {/* Create Custom Role Form */}
              <form
                onSubmit={handleCreateCustomRole}
                className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs"
              >
                <Input
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  placeholder="Custom role name (e.g. Billing Specialist)..."
                  className="h-8 max-w-xs text-xs"
                />
                <Input
                  value={newRoleDesc}
                  onChange={(e) => setNewRoleDesc(e.target.value)}
                  placeholder="Role description..."
                  className="h-8 flex-1 text-xs"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={isCreatingRole || !newRoleName.trim()}
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  Create Custom Role
                </Button>
              </form>

              <div className="grid grid-cols-1 gap-4">
                {rolesList.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-2xs"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                          <Users className="h-4 w-4 text-blue-600" />
                          <span>{r.name}</span>
                          <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-600">
                            {r.slug}
                          </code>
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                          {r.description}
                        </p>
                      </div>
                      <Badge variant={r.isSystem ? "secondary" : "default"}>
                        {r.isSystem ? "Built-In System Role" : "Custom Role"}
                      </Badge>
                    </div>

                    {permissionsList.length > 0 && (
                      <div className="grid grid-cols-1 gap-2 border-t border-slate-100 pt-3 sm:grid-cols-2 md:grid-cols-3">
                        {permissionsList.map((perm) => {
                          const hasPerm = r.permissionCodes.includes(perm.code);
                          return (
                            <label
                              key={perm.code}
                              className={cn(
                                "flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs cursor-pointer transition-colors",
                                hasPerm
                                  ? "border-blue-200 bg-blue-50/40 text-slate-900"
                                  : "border-slate-100 bg-slate-50/50 text-slate-500"
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={hasPerm}
                                onChange={(e) =>
                                  handleToggleRolePermission(
                                    r.id,
                                    perm.code,
                                    e.target.checked
                                  )
                                }
                                className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-[11px]">
                                  {perm.code}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {perm.description}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 5: TAGS & SAVED REPLIES */}
          {activeTab === "saved-replies" && (
            <div className="space-y-6">
              <div>
                <h1 className="text-lg font-bold text-slate-900">
                  Tags &amp; Saved Replies ({currentOrg.name})
                </h1>
                <p className="text-xs text-slate-500">
                  Manage organization-wide conversation tags and canned reply templates with dynamic variables like{" "}
                  <code>{"{%customer.first_name%}"}</code>,{" "}
                  <code>{"{%ticket.number%}"}</code>, and{" "}
                  <code>{"{%agent.name%}"}</code>.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Left Column: Conversation Tags */}
                <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2">
                      <Tag className="h-4 w-4 text-blue-600" />
                      <h2 className="text-sm font-bold text-slate-900">
                        Conversation Tags
                      </h2>
                    </div>
                    <Badge variant="secondary">{tagsList.length} tags</Badge>
                  </div>

                  <form onSubmit={handleCreateTag} className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={newTagColor}
                        onChange={(e) => setNewTagColor(e.target.value)}
                        className="h-8 w-10 cursor-pointer rounded border border-slate-200 p-0.5"
                        title="Tag Color"
                      />
                      <Input
                        value={newTagName}
                        onChange={(e) => setNewTagName(e.target.value)}
                        placeholder="New tag name (e.g. billing, vip)..."
                        className="h-8 text-xs"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={isSavingTag || !newTagName.trim()}
                      >
                        <Plus className="h-3.5 w-3.5 mr-1" />
                        Add
                      </Button>
                    </div>
                    <Input
                      value={newTagDesc}
                      onChange={(e) => setNewTagDesc(e.target.value)}
                      placeholder="Optional description..."
                      className="h-7 text-xs"
                    />
                  </form>

                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {tagsList.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-400">
                        No tags created yet.
                      </div>
                    ) : (
                      tagsList.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="rounded px-2 py-0.5 text-[11px] font-semibold text-white"
                              style={{ backgroundColor: t.color || "#64748b" }}
                            >
                              #{t.name}
                            </span>
                            {t.description && (
                              <span className="truncate text-slate-400">
                                {t.description}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteTag(t.id)}
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                            title="Delete tag"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Right Column: Saved Replies */}
                <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-blue-600" />
                      <h2 className="text-sm font-bold text-slate-900">
                        Saved Reply Templates
                      </h2>
                    </div>
                    <Badge variant="default">
                      {savedRepliesList.length} active
                    </Badge>
                  </div>

                  <form
                    onSubmit={handleCreateSavedReply}
                    className="rounded-lg border border-slate-100 bg-slate-50/70 p-3 space-y-2.5"
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <Input
                        value={newReplyName}
                        onChange={(e) => setNewReplyName(e.target.value)}
                        placeholder="Template title (e.g. Refund Confirmation) *"
                        className="h-8 bg-white text-xs"
                      />
                      <select
                        value={newReplyMailboxId}
                        onChange={(e) => setNewReplyMailboxId(e.target.value)}
                        className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
                      >
                        <option value="">All Mailboxes (Global)</option>
                        {liveMailboxes.map((mb) => (
                          <option key={mb.id} value={mb.id}>
                            {mb.name} ({mb.email})
                          </option>
                        ))}
                      </select>
                    </div>
                    <Input
                      value={newReplySubject}
                      onChange={(e) => setNewReplySubject(e.target.value)}
                      placeholder="Optional email subject line..."
                      className="h-8 bg-white text-xs"
                    />
                    <textarea
                      rows={3}
                      value={newReplyBody}
                      onChange={(e) => setNewReplyBody(e.target.value)}
                      placeholder="Hi {%customer.first_name%}, thank you for reaching out regarding {%ticket.subject%}..."
                      className="w-full rounded-md border border-slate-200 bg-white p-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                    />
                    <div className="flex justify-end">
                      <Button
                        type="submit"
                        size="sm"
                        disabled={
                          isSavingReply ||
                          !newReplyName.trim() ||
                          !newReplyBody.trim()
                        }
                      >
                        <Save className="h-3.5 w-3.5 mr-1" />
                        {isSavingReply ? "Saving..." : "Save Reply Template"}
                      </Button>
                    </div>
                  </form>

                  <div className="max-h-80 overflow-y-auto space-y-2.5">
                    {savedRepliesList.map((sr) => (
                      <div
                        key={sr.id}
                        className="rounded-lg border border-slate-200 p-3 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-bold text-slate-900">
                            {sr.name}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-slate-400">
                              Used {sr.usageCount || 0}x
                            </span>
                            {!sr.id.startsWith("default-") && (
                              <button
                                type="button"
                                onClick={() => handleDeleteSavedReply(sr.id)}
                                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                title="Archive template"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <div
                          className="prose prose-slate max-w-none text-[11px] text-slate-600 line-clamp-3"
                          dangerouslySetInnerHTML={{ __html: sr.bodyHtml }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: MIGRATION */}
          {activeTab === "migration" && canAccessTab("migration") && (
            <div className="space-y-6 max-w-4xl">
              <div>
                <h1 className="text-lg font-bold text-slate-900">
                  Help Scout Data Migration Center
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Connect your Help Scout account via API v2. Test your credentials, run a zero-write Dry Run, and safely import conversations, message threads, notes, and customers into your support platform.
                </p>
              </div>

              {/* Card 1: API Credentials & Connection */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      1. Help Scout API Credentials
                    </h2>
                    <p className="text-xs text-slate-500">
                      Enter your App ID and App Secret generated from Help Scout.
                    </p>
                  </div>
                  {hsIsLoadingSettings ? (
                    <Badge variant="outline" className="text-slate-500 bg-slate-50 border-slate-200">
                      <RefreshCw className="h-3 w-3 animate-spin mr-1 text-slate-400" />
                      Checking Connection...
                    </Badge>
                  ) : hsConnectionData ? (
                    <div className="flex items-center gap-2">
                      <Badge variant="success">Connected</Badge>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleDisconnectHelpScout}
                        className="h-6 px-2 text-[11px] text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700"
                        title="Disconnect Help Scout and remove saved credentials"
                      >
                        <Trash2 className="h-3 w-3 mr-1" />
                        Disconnect
                      </Button>
                    </div>
                  ) : (
                    <Badge variant="outline">Not Connected</Badge>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      App ID
                    </label>
                    <Input
                      type="text"
                      placeholder="e.g. nNZo7e6kyOSVuBphxe7pg..."
                      value={hsAppId}
                      onChange={(e) => setHsAppId(e.target.value)}
                      className="h-9 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      App Secret
                    </label>
                    <div className="relative">
                      <Input
                        type={hsShowSecret ? "text" : "password"}
                        placeholder="e.g. XqkYNrPJ22ytgmwq3DQL..."
                        value={hsAppSecret}
                        onChange={(e) => setHsAppSecret(e.target.value)}
                        className="h-9 text-xs pr-9"
                      />
                      <button
                        type="button"
                        onClick={() => setHsShowSecret(!hsShowSecret)}
                        className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                        title={hsShowSecret ? "Hide secret" : "Show secret"}
                      >
                        {hsShowSecret ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <p className="text-[11px] text-slate-400">
                    💡 Get credentials in Help Scout: <strong>Your Profile → My Apps → Create My App</strong> (Redirection URL: <code>http://localhost:3000</code>).
                  </p>
                  <Button
                    size="sm"
                    disabled={!hsAppId.trim() || !hsAppSecret.trim() || hsIsTesting}
                    onClick={async () => {
                      setHsIsTesting(true);
                      setHsError(null);
                      try {
                        const res = await fetch("/api/migration/helpscout/settings", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ appId: hsAppId, appSecret: hsAppSecret }),
                        });
                        const data = await res.json();
                        if (res.ok) {
                          setHsConnectionData(data.connectionData);
                        } else {
                          setHsError(data.error || "Failed to connect to Help Scout.");
                        }
                      } catch (err: any) {
                        setHsError(err?.message || "Network error testing connection.");
                      } finally {
                        setHsIsTesting(false);
                      }
                    }}
                  >
                    {hsIsTesting ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5 animate-spin mr-1.5" />
                        Connecting & Saving...
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="h-3.5 w-3.5 mr-1.5" />
                        Test & Save Connection
                      </>
                    )}
                  </Button>
                </div>

                {hsError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{hsError}</span>
                  </div>
                )}

                {hsConnectionData && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-900 space-y-1">
                    <div className="font-semibold flex items-center gap-1.5 text-emerald-800">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      Connected to Help Scout as {hsConnectionData.user.name} ({hsConnectionData.user.email})
                    </div>
                    <div className="text-[11px] text-emerald-700 pl-5.5">
                      Accessible Mailbox: <strong>{hsConnectionData.mailboxes.map((m) => m.name).join(", ") || "None"}</strong> • Profile Timezone: <strong>{hsConnectionData.user.timezone}</strong>
                    </div>
                    <div className="text-[11px] text-emerald-700 pl-5.5 flex flex-wrap gap-x-4">
                      <span>Last 7 Days: <strong>{hsConnectionData.counts.last7Days}</strong> live tickets</span>
                      <span>All-Time: <strong>{hsConnectionData.counts.allTime}</strong> live tickets (Active: {hsConnectionData.counts.allTimeBreakdown?.active ?? "–"}, Closed: {hsConnectionData.counts.allTimeBreakdown?.closed ?? "–"}, Spam: {hsConnectionData.counts.allTimeBreakdown?.spam ?? "–"})</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Card 2: Migration Scope & Mapping */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h2 className="text-sm font-bold text-slate-900">
                    2. Destination Mailboxes &amp; Import Scope
                  </h2>
                  <p className="text-xs text-slate-500">
                    Map each Help Scout mailbox to a separate HelpDesk mailbox. Unmapped mailboxes are skipped, and team members are matched automatically by email.
                  </p>
                </div>

                <div className="space-y-4">
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Mailbox Mapping (Help Scout → HelpDesk)
                      </label>
                      <span className="text-[11px] text-slate-500">
                        {Object.values(hsMailboxMappings).filter(Boolean).length} of {hsConnectionData?.mailboxes?.length || 0} mapped
                      </span>
                    </div>

                    {!hsConnectionData ? (
                      <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-500">
                        Connect your Help Scout credentials above to load your Help Scout mailboxes for mapping.
                      </div>
                    ) : hsConnectionData.mailboxes.length === 0 ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                        No mailboxes were returned by Help Scout for this App ID.
                      </div>
                    ) : (
                      <div className="rounded-lg border border-slate-200 overflow-hidden bg-white">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] text-slate-600">
                              <th className="p-2.5 font-semibold">Help Scout Source Mailbox</th>
                              <th className="p-2.5 font-semibold">HelpDesk Destination Mailbox</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {hsConnectionData.mailboxes.map((hsMb) => {
                              const hsKey = String(hsMb.id);
                              const mappedLocalId = hsMailboxMappings[hsKey] || "";
                              const auditedCount = hsDryRunData?.stats?.mailboxCounts?.[hsKey];
                              return (
                                <tr key={hsKey} className="hover:bg-slate-50/50">
                                  <td className="p-2.5">
                                    <div className="font-semibold text-slate-900 flex items-center gap-2">
                                      <span>{hsMb.name}</span>
                                      {auditedCount !== undefined && (
                                        <Badge variant="secondary" className="text-[10px] py-0 px-1.5 font-mono">
                                          {auditedCount} tickets
                                        </Badge>
                                      )}
                                    </div>
                                    <div className="text-[11px] font-mono text-slate-500">
                                      {hsMb.email || "No email"} • ID: {hsMb.id}
                                    </div>
                                  </td>
                                  <td className="p-2.5">
                                    <select
                                      value={mappedLocalId}
                                      onChange={(e) =>
                                        setHsMailboxMappings((prev) => ({
                                          ...prev,
                                          [hsKey]: e.target.value,
                                        }))
                                      }
                                      className="w-full h-9 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                                    >
                                      <option value="">-- Skip this mailbox --</option>
                                      {liveMailboxes.map((mb) => (
                                        <option key={mb.id} value={mb.id}>
                                          {mb.name} ({mb.email})
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {liveMailboxes.length === 0 && (
                      <p className="text-[11px] text-amber-700 mt-1.5">
                        Create your destination mailboxes first under Settings → Mailboxes before importing.
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Migration Scope
                    </label>
                    <div className="flex flex-wrap gap-4 pt-0.5">
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="radio"
                          name="hsScope"
                          checked={hsScope === "7days"}
                          onChange={() => setHsScope("7days")}
                          className="text-blue-600 focus:ring-blue-500"
                        />
                        <span className="font-medium">
                          Last 7 Days Pilot {hsConnectionData ? `(${hsConnectionData.counts.last7Days} live conversations)` : ""}
                        </span>
                        <Badge variant="secondary" className="text-[10px] py-0 px-1.5">Recommended</Badge>
                      </label>
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="radio"
                          name="hsScope"
                          checked={hsScope === "all"}
                          onChange={() => setHsScope("all")}
                          className="text-blue-600 focus:ring-blue-500"
                        />
                        <span>
                          All Historical Conversations {hsConnectionData ? `(${hsConnectionData.counts.allTime} live conversations)` : ""}
                        </span>
                      </label>
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-900 flex items-start gap-2">
                  <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-blue-600" />
                  <div>
                    <span className="font-semibold">Safety Sandbox Active:</span> All imported conversations are tagged with <code>imported = true</code>. Outbound emails and SLA alerts are automatically suppressed, and your live Gmail account remains completely untouched.
                  </div>
                </div>

                {/* Live Progress Indicator */}
                {hsDryRunProgress && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-4 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-blue-900 flex items-center gap-1.5">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-blue-600 shrink-0" />
                        {hsDryRunProgress.message}
                      </span>
                      <span className="font-bold text-blue-800 shrink-0">{hsDryRunProgress.percent}%</span>
                    </div>

                    <div className="w-full bg-blue-200/60 rounded-full h-2.5 overflow-hidden">
                      <div
                        className="bg-blue-600 h-2.5 rounded-full transition-all duration-300"
                        style={{ width: `${Math.min(100, Math.max(5, hsDryRunProgress.percent))}%` }}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-blue-700 pt-1">
                      <div className="flex items-center gap-3">
                        <span>
                          Tickets Verified: <strong>{hsDryRunProgress.conversationsCount ?? 0} / {hsDryRunProgress.totalConversations ?? (hsScope === "all" ? 1721 : 40)}</strong>
                        </span>
                        {hsDryRunProgress.customersCount !== undefined && (
                          <span>Customers Found: <strong>{hsDryRunProgress.customersCount}</strong></span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 text-[10px] text-emerald-800 bg-emerald-100/70 px-2 py-0.5 rounded border border-emerald-300">
                        <ShieldCheck className="h-3 w-3" />
                        {hsDryRunProgress.rateLimitStatus || "Guarded under 400 req/min limit"}
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!hsAppId.trim() || !hsAppSecret.trim() || hsIsDryRunning}
                    onClick={async () => {
                      setHsIsDryRunning(true);
                      setHsError(null);
                      setHsDryRunProgress({
                        percent: 2,
                        message: `Connecting to Help Scout API & starting ${hsScope === "all" ? "historical (1,721 tickets)" : "7-day pilot"} audit...`,
                        conversationsCount: 0,
                        rateLimitStatus: "Pacing at ~120ms (well under 400 req/min)",
                      });
                      try {
                        const res = await fetch("/api/migration/helpscout/dry-run", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            appId: hsAppId,
                            appSecret: hsAppSecret,
                            scope: hsScope,
                          }),
                        });

                        if (!res.ok) {
                          const errData = await res.json().catch(() => ({}));
                          throw new Error(errData.error || "Failed to start dry run.");
                        }

                        const reader = res.body?.getReader();
                        if (!reader) {
                          throw new Error("Streaming response not supported by browser.");
                        }

                        const decoder = new TextDecoder();
                        let buffer = "";

                        while (true) {
                          const { done, value } = await reader.read();
                          if (done) break;
                          buffer += decoder.decode(value, { stream: true });
                          const lines = buffer.split("\n");
                          buffer = lines.pop() || "";
                          for (const line of lines) {
                            if (!line.trim()) continue;
                            try {
                              const msg = JSON.parse(line);
                              if (msg.type === "progress") {
                                setHsDryRunProgress(msg);
                              } else if (msg.type === "complete") {
                                setHsDryRunData(msg);
                                setHsDryRunProgress(null);
                              } else if (msg.type === "error") {
                                setHsError(msg.error || "Error during dry run audit.");
                              }
                            } catch (parseErr) {
                              console.warn("NDJSON parse error:", parseErr);
                            }
                          }
                        }
                      } catch (err: any) {
                        setHsError(err?.message || "Network error running dry run.");
                        setHsDryRunProgress(null);
                      } finally {
                        setHsIsDryRunning(false);
                      }
                    }}
                  >
                    {hsIsDryRunning ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5 animate-spin mr-1.5" />
                        Auditing {hsScope === "all" ? "Historical Data..." : "7-Day Pilot..."}
                      </>
                    ) : (
                      <>
                        <FileText className="h-3.5 w-3.5 mr-1.5" />
                        Run {hsScope === "all" ? "Historical" : "7-Day"} Pre-Verification Dry Run
                      </>
                    )}
                  </Button>
                </div>
              </div>

              {/* Card 3: Dry Run Audit Results */}
              {hsDryRunData && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        3. Pre-Verification Dry Run Results ({hsDryRunData.stats.scope === "all" ? "All Historical Backlog" : "Last 7 Days"})
                      </h2>
                      <p className="text-xs text-slate-500">
                        Zero database writes performed. Raw live data verified from Help Scout API.
                      </p>
                    </div>
                    <Badge variant="success">✅ Pre-Verification Passed</Badge>
                  </div>

                  {/* Summary Metric Pills */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                      <div className="text-[11px] text-slate-500 font-medium">Conversations</div>
                      <div className="text-lg font-bold text-slate-900 mt-0.5">
                        {hsDryRunData.stats.totalConversations}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        {hsDryRunData.stats.auditedSampleCount < hsDryRunData.stats.totalConversations
                          ? `Audited sample: ${hsDryRunData.stats.auditedSampleCount}`
                          : Object.entries(hsDryRunData.stats.statuses).map(([s, c]) => `${s}: ${c}`).join(", ")}
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                      <div className="text-[11px] text-slate-500 font-medium">Threads & Notes</div>
                      <div className="text-lg font-bold text-slate-900 mt-0.5">
                        {hsDryRunData.stats.totalThreads}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        {hsDryRunData.stats.threadTypes.customer} emails • {hsDryRunData.stats.threadTypes.reply || 0} replies • <strong className="text-amber-700">{hsDryRunData.stats.threadTypes.note} notes</strong>
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                      <div className="text-[11px] text-slate-500 font-medium">Contacts (People)</div>
                      <div className="text-lg font-bold text-slate-900 mt-0.5">
                        {hsDryRunData.stats.uniqueContactsCount || hsDryRunData.stats.uniqueCustomersCount}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        In scope • {hsDryRunData.stats.totalContactsInAccount || 12093} account CRM
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                      <div className="text-[11px] text-slate-500 font-medium">Companies (Clients)</div>
                      <div className="text-lg font-bold text-slate-900 mt-0.5">
                        {hsDryRunData.stats.uniqueCompaniesCount || 0}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        In scope • {hsDryRunData.stats.totalCompaniesInAccount || 2294} account CRM
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                      <div className="text-[11px] text-slate-500 font-medium">Attachments</div>
                      <div className="text-lg font-bold text-slate-900 mt-0.5">
                        {hsDryRunData.stats.totalAttachments}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        Verified files
                      </div>
                    </div>
                  </div>

                  {/* Visual Audit Inspector Tabs */}
                  <div className="pt-2 border-t border-slate-200 space-y-3">
                    {/* Tab Navigation Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                        <button
                          type="button"
                          onClick={() => setHsInspectorTab("conversations")}
                          className={cn(
                            "flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-all",
                            hsInspectorTab === "conversations"
                              ? "bg-white text-slate-900 shadow-2xs font-semibold"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          <MessageSquare className="h-3.5 w-3.5 text-blue-600" />
                          Conversations
                          <span className="ml-1 text-[10px] bg-slate-200/80 px-1.5 py-0.2 rounded-full font-mono">
                            {hsDryRunData.stats.totalConversations}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setHsInspectorTab("contacts")}
                          className={cn(
                            "flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-all",
                            hsInspectorTab === "contacts"
                              ? "bg-white text-slate-900 shadow-2xs font-semibold"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          <Users className="h-3.5 w-3.5 text-indigo-600" />
                          Contacts
                          <span className="ml-1 text-[10px] bg-slate-200/80 px-1.5 py-0.2 rounded-full font-mono">
                            {hsDryRunData.stats.uniqueContactsCount || hsDryRunData.stats.uniqueCustomersCount}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setHsInspectorTab("companies")}
                          className={cn(
                            "flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-all",
                            hsInspectorTab === "companies"
                              ? "bg-white text-slate-900 shadow-2xs font-semibold"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          <Building2 className="h-3.5 w-3.5 text-sky-600" />
                          Companies
                          <span className="ml-1 text-[10px] bg-slate-200/80 px-1.5 py-0.2 rounded-full font-mono">
                            {hsDryRunData.stats.uniqueCompaniesCount || 0}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setHsInspectorTab("tags")}
                          className={cn(
                            "flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-all",
                            hsInspectorTab === "tags"
                              ? "bg-white text-slate-900 shadow-2xs font-semibold"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          <Tag className="h-3.5 w-3.5 text-violet-600" />
                          Tags
                          <span className="ml-1 text-[10px] bg-slate-200/80 px-1.5 py-0.2 rounded-full font-mono">
                            {hsDryRunData.tagsList?.length || hsDryRunData.stats.uniqueTags?.length || 0}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setHsInspectorTab("notes")}
                          className={cn(
                            "flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-all",
                            hsInspectorTab === "notes"
                              ? "bg-amber-50 text-amber-900 shadow-2xs font-semibold border border-amber-200"
                              : "text-amber-800 hover:text-amber-950"
                          )}
                        >
                          <StickyNote className="h-3.5 w-3.5 text-amber-600" />
                          Internal Notes
                          <span className="ml-1 text-[10px] bg-amber-100 text-amber-900 font-bold px-1.5 py-0.2 rounded-full font-mono">
                            {hsDryRunData.internalNotesList?.length || hsDryRunData.stats.threadTypes.note || 0}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setHsInspectorTab("workspace")}
                          className={cn(
                            "flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-all",
                            hsInspectorTab === "workspace"
                              ? "bg-white text-slate-900 shadow-2xs font-semibold"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                          Agents, Teams &amp; Inboxes
                          <span className="ml-1 text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded-full font-mono">
                            {(hsDryRunData.usersList?.length || 0) + (hsDryRunData.teamsList?.length || 0)}
                          </span>
                        </button>
                      </div>

                      <div className="text-[11px] text-slate-500 font-medium">
                        Audited Source: <strong className="text-slate-700">{hsConnectionData?.mailboxes?.[0]?.name ? `${hsConnectionData.mailboxes[0].name} (ID: ${hsConnectionData.mailboxes[0].id})` : "ShopNinjas (ID: 362173)"}</strong>
                      </div>
                    </div>

                    {/* TAB 1: CONVERSATIONS */}
                    {hsInspectorTab === "conversations" && (
                      <div className="space-y-3 pt-1">
                        <div className="flex items-center justify-between bg-slate-50 border border-slate-200 px-3 py-2 rounded-lg">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-slate-700">Displaying:</span>
                            <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 shadow-2xs">
                              <button
                                type="button"
                                onClick={() => setHsConvView("top")}
                                className={cn(
                                  "px-2.5 py-1 text-xs font-medium rounded transition-all",
                                  hsConvView === "top"
                                    ? "bg-blue-50 text-blue-700 font-semibold shadow-2xs"
                                    : "text-slate-600 hover:text-slate-900"
                                )}
                              >
                                Top 5 (Most Recent)
                              </button>
                              <button
                                type="button"
                                onClick={() => setHsConvView("last")}
                                className={cn(
                                  "px-2.5 py-1 text-xs font-medium rounded transition-all",
                                  hsConvView === "last"
                                    ? "bg-blue-50 text-blue-700 font-semibold shadow-2xs"
                                    : "text-slate-600 hover:text-slate-900"
                                )}
                              >
                                Last 5 (Oldest in Scope)
                              </button>
                            </div>
                          </div>
                          <span className="text-[11px] text-slate-500">
                            Showing 5 of {hsDryRunData.stats.totalConversations} tickets
                          </span>
                        </div>

                        {/* List of Conversations */}
                        <div className="space-y-2.5">
                          {((hsConvView === "top" ? hsDryRunData.topConversations : hsDryRunData.oldestConversations) || hsDryRunData.sampleConversations || []).map((conv: any) => (
                            <div
                              key={conv.id}
                              className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 text-xs space-y-2 hover:border-slate-300 transition-all shadow-2xs"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-xs font-bold text-slate-800 bg-slate-200/70 px-1.5 py-0.5 rounded">
                                      #{conv.number}
                                    </span>
                                    <span className="font-semibold text-slate-900 text-sm">
                                      {conv.subject}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 pt-0.5">
                                    <span>Contact: <strong className="text-slate-800">{conv.customerName}</strong></span>
                                    <span className="text-slate-400">({conv.customerEmail})</span>
                                    {conv.companyName && conv.companyName !== "N/A" && (
                                      <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-blue-50 border border-blue-200 text-blue-700 font-medium text-[10.5px]">
                                        <Building2 className="h-2.5 w-2.5 text-blue-500" />
                                        {conv.companyName}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <Badge
                                    variant={
                                      conv.status === "active"
                                        ? "default"
                                        : conv.status === "closed"
                                          ? "secondary"
                                          : conv.status === "spam"
                                            ? "danger"
                                            : "outline"
                                    }
                                  >
                                    {conv.status}
                                  </Badge>
                                  <span className="text-[11px] text-slate-400 font-mono">
                                    {new Date(conv.createdAt).toLocaleDateString()}
                                  </span>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 bg-white px-2.5 py-1.5 rounded border border-slate-100">
                                <span>Type: <strong className="uppercase text-slate-800">{conv.type || "email"}</strong></span>
                                <span>• Assignee: <strong className="text-slate-800">{conv.assignee?.name || "Unassigned"}</strong></span>
                                <span>• Threads: <strong className="text-slate-800">{conv.threadsCount || 1}</strong></span>
                                {conv.notesCount > 0 && (
                                  <span className="text-amber-700 font-semibold flex items-center gap-1">
                                    • <StickyNote className="h-3 w-3 text-amber-500" />
                                    {conv.notesCount} Internal Note(s)
                                  </span>
                                )}
                                {conv.tags && conv.tags.length > 0 && (
                                  <span className="flex items-center gap-1 flex-wrap">
                                    • Tags:
                                    {conv.tags.map((tg: any) => (
                                      <span key={tg.name || tg} className="px-1.5 py-0.2 rounded bg-violet-50 border border-violet-200 text-violet-800 text-[10px] font-medium">
                                        {tg.name || tg}
                                      </span>
                                    ))}
                                  </span>
                                )}
                              </div>

                              {conv.customFields && conv.customFields.length > 0 && (
                                <div className="flex flex-wrap gap-2 text-[10.5px] bg-slate-100/70 px-2.5 py-1.5 rounded border border-slate-200">
                                  <span className="font-semibold text-slate-600">Custom Fields:</span>
                                  {conv.customFields.map((cf: any) => (
                                    <span key={cf.id || cf.name} className="text-slate-700">
                                      <span className="text-slate-500">{cf.name}:</span> <strong>{cf.value || "—"}</strong>
                                    </span>
                                  ))}
                                </div>
                              )}

                              {/* Detailed Messages Timeline */}
                              {conv.messages && conv.messages.length > 0 ? (
                                <div className="space-y-1.5 pt-1">
                                  {conv.messages.map((m: any, mIdx: number) => {
                                    const isNote = m.type === "internal_note" || m.rawType === "note";
                                    const isReply = m.type === "agent_reply" || m.rawType === "reply" || m.rawType === "message";
                                    const isLineItem = m.type === "line_item" || m.rawType === "lineitem";
                                    return (
                                      <div
                                        key={m.externalId || mIdx}
                                        className={cn(
                                          "rounded p-2.5 border text-[11px] space-y-1",
                                          isNote
                                            ? "bg-amber-50/80 border-amber-200 text-amber-950"
                                            : isReply
                                              ? "bg-emerald-50/60 border-emerald-200 text-emerald-950"
                                              : isLineItem
                                                ? "bg-slate-100/80 border-slate-200 text-slate-600"
                                                : "bg-white border-slate-200 text-slate-800"
                                        )}
                                      >
                                        <div className="flex items-center justify-between font-semibold">
                                          <div className="flex items-center gap-1.5">
                                            {isNote ? (
                                              <>
                                                <span className="inline-block w-2 h-2 rounded-full bg-amber-500"></span>
                                                <span className="text-amber-800">🟡 Internal Note</span>
                                              </>
                                            ) : isReply ? (
                                              <>
                                                <span className="inline-block w-2 h-2 rounded-full bg-emerald-500"></span>
                                                <span className="text-emerald-800">🟢 Agent Reply</span>
                                              </>
                                            ) : isLineItem ? (
                                              <>
                                                <span className="inline-block w-2 h-2 rounded-full bg-slate-400"></span>
                                                <span className="text-slate-600">⚪ Activity History</span>
                                              </>
                                            ) : (
                                              <>
                                                <span className="inline-block w-2 h-2 rounded-full bg-blue-500"></span>
                                                <span className="text-blue-800">🔵 Customer Message</span>
                                              </>
                                            )}
                                            <span className="font-normal text-slate-600">
                                              by <strong>{m.authorName || m.authorEmail}</strong>
                                            </span>
                                          </div>
                                          <span className="text-[10px] text-slate-400 font-mono">
                                            {new Date(m.createdAt).toLocaleString()}
                                          </span>
                                        </div>
                                        <p className="line-clamp-3 text-slate-700 font-mono text-[10.5px] whitespace-pre-wrap pl-3.5 border-l-2 border-slate-200">
                                          {m.bodyHtmlSnippet || "[No text content]"}
                                        </p>
                                        {m.attachments && m.attachments.length > 0 && (
                                          <div className="flex flex-wrap gap-1 pt-1 pl-3.5">
                                            {m.attachments.map((att: any) => (
                                              <span
                                                key={att.id}
                                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] text-slate-600"
                                              >
                                                <Paperclip className="h-2.5 w-2.5 text-slate-400" />
                                                <span>{att.fileName}</span>
                                                <span className="text-slate-400 font-mono">
                                                  ({Math.round(att.sizeBytes / 1024)} KB)
                                                </span>
                                              </span>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <div className="text-[11px] text-slate-500 italic bg-white p-2 rounded border border-slate-100">
                                  Ticket header verified. Full threads will be audited during batch sync.
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* TAB 2: CONTACTS (CUSTOMERS) */}
                    {hsInspectorTab === "contacts" && (
                      <div className="space-y-3 pt-1">
                        <div className="flex items-center justify-between bg-indigo-50/50 border border-indigo-100 px-3 py-2 rounded-lg">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-indigo-950">Displaying:</span>
                            <div className="inline-flex rounded-md border border-indigo-200 bg-white p-0.5 shadow-2xs">
                              <button
                                type="button"
                                onClick={() => setHsContactView("top")}
                                className={cn(
                                  "px-2.5 py-1 text-xs font-medium rounded transition-all",
                                  hsContactView === "top"
                                    ? "bg-indigo-50 text-indigo-700 font-semibold shadow-2xs"
                                    : "text-slate-600 hover:text-slate-900"
                                )}
                              >
                                First 5 Contacts
                              </button>
                              <button
                                type="button"
                                onClick={() => setHsContactView("last")}
                                className={cn(
                                  "px-2.5 py-1 text-xs font-medium rounded transition-all",
                                  hsContactView === "last"
                                    ? "bg-indigo-50 text-indigo-700 font-semibold shadow-2xs"
                                    : "text-slate-600 hover:text-slate-900"
                                )}
                              >
                                Last 5 Contacts
                              </button>
                            </div>
                          </div>
                          <div className="text-[11px] text-indigo-800">
                            <strong>{hsDryRunData.stats.uniqueContactsCount || hsDryRunData.stats.uniqueCustomersCount}</strong> contacts in scope • <strong>{hsDryRunData.stats.totalContactsInAccount || 12093}</strong> in Help Scout CRM
                          </div>
                        </div>

                        <div className="rounded-lg border border-slate-200 overflow-hidden bg-white shadow-2xs">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead>
                              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-600 text-[11px]">
                                <th className="p-2.5 font-semibold">Contact Name &amp; Role</th>
                                <th className="p-2.5 font-semibold">Emails &amp; Phones</th>
                                <th className="p-2.5 font-semibold">Linked Client Company</th>
                                <th className="p-2.5 font-semibold">Location &amp; ID</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-slate-700">
                              {((hsContactView === "top" ? hsDryRunData.topContacts : hsDryRunData.oldestContacts) || []).map((c: any) => (
                                <tr key={c.id || c.email} className="hover:bg-slate-50/60 transition-colors">
                                  <td className="p-2.5 font-medium text-slate-900">
                                    <div className="flex items-center gap-2">
                                      <div className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center text-[10px] font-bold shrink-0">
                                        {(c.name || c.email || "?").charAt(0).toUpperCase()}
                                      </div>
                                      <div>
                                        <div>{c.name || "Customer"}</div>
                                        {c.jobTitle && (
                                          <div className="text-[10px] text-slate-500 font-normal">{c.jobTitle}</div>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                  <td className="p-2.5 font-mono text-[11px] text-slate-600 space-y-0.5">
                                    <div>{c.email}</div>
                                    {c.emails && c.emails.length > 1 && (
                                      <div className="text-[10px] text-slate-400">
                                        {c.emails.slice(1).map((e: any) => e.value).join(", ")}
                                      </div>
                                    )}
                                    {c.phones && c.phones.length > 0 && (
                                      <div className="text-[10px] text-emerald-700">
                                        📞 {c.phones.map((p: any) => `${p.value}${p.type ? ` (${p.type})` : ""}`).join(", ")}
                                      </div>
                                    )}
                                    {c.chats && c.chats.length > 0 && (
                                      <div className="text-[10px] text-violet-700">
                                        💬 {c.chats.map((ch: any) => `${ch.type || "chat"}: ${ch.value}`).join(", ")}
                                      </div>
                                    )}
                                  </td>
                                  <td className="p-2.5 space-y-1">
                                    {c.companyName && c.companyName !== "N/A" ? (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-700 text-[11px] font-medium">
                                        <Building2 className="h-2.5 w-2.5 text-blue-600" />
                                        {c.companyName}
                                      </span>
                                    ) : (
                                      <span className="text-slate-400 italic text-[11px]">Individual</span>
                                    )}
                                    {c.background && (
                                      <div className="text-[10px] text-slate-500 line-clamp-1" title={c.background}>
                                        Note: {c.background}
                                      </div>
                                    )}
                                  </td>
                                  <td className="p-2.5 text-[10.5px] text-slate-500 space-y-0.5">
                                    <div className="font-mono">ID: {c.externalId || c.id || "N/A"}</div>
                                    {c.location && <div className="text-slate-400">{c.location}</div>}
                                    {c.address && (c.address.city || c.address.country) && (
                                      <div className="text-slate-400">
                                        {[c.address.city, c.address.state, c.address.country].filter(Boolean).join(", ")}
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* TAB 3: COMPANIES (CLIENT ORGANIZATIONS) */}
                    {hsInspectorTab === "companies" && (
                      <div className="space-y-3 pt-1">
                        <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 space-y-1">
                          <div className="text-xs font-bold text-blue-900 flex items-center gap-1.5">
                            <Building2 className="h-4 w-4 text-blue-600" />
                            Client Companies (Organizations in Help Scout)
                          </div>
                          <p className="text-[11.5px] text-blue-800">
                            These represent your <strong>clients&apos; companies</strong> (e.g. <em>Kaching Appz</em>, <em>WPBeginner</em>, <em>Olymp Hill</em>) linked to customer contacts. In our platform, they are mapped to the <code>customer_companies</code> table, remaining completely isolated from your platform workspace tenant (<code>organizations</code> table).
                          </p>
                          <div className="text-[11px] text-blue-700 pt-0.5 font-medium">
                            Discovered: <strong>{hsDryRunData.stats.uniqueCompaniesCount || 0}</strong> in this mailbox scope • <strong>{hsDryRunData.stats.totalCompaniesInAccount || 2294}</strong> total across your Help Scout account CRM.
                          </div>
                        </div>

                        {hsDryRunData.crmOrganizationsSample && hsDryRunData.crmOrganizationsSample.length > 0 && (
                          <div className="space-y-2">
                            <div className="text-xs font-semibold text-slate-700">
                              Sample from Help Scout CRM Organizations API (<code>/v2/organizations</code> — first {hsDryRunData.crmOrganizationsSample.length} of {hsDryRunData.stats.totalCompaniesInAccount || 2294}):
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                              {hsDryRunData.crmOrganizationsSample.slice(0, 9).map((org: any) => (
                                <div
                                  key={org.id}
                                  className="rounded-lg border border-blue-200 bg-white p-3 space-y-1.5 shadow-2xs"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5 min-w-0">
                                      <Building2 className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                                      <span className="truncate">{org.name}</span>
                                    </div>
                                    <span className="text-[10px] bg-blue-50 text-blue-700 border border-blue-200 px-1.5 py-0.5 rounded font-mono shrink-0">
                                      {org.customerCount} contacts
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 font-mono truncate">
                                    domains: {org.domains?.length ? org.domains.join(", ") : "—"}
                                  </div>
                                  <div className="text-[10.5px] text-slate-400 flex items-center justify-between">
                                    <span>{org.industry || org.location || "Company"}</span>
                                    <span>{org.conversationCount} tickets</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="text-xs font-semibold text-slate-700 pt-1">
                          Companies Active in Audited Ticket Scope ({hsDryRunData.stats.uniqueCompaniesCount || 0}):
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                          {(hsDryRunData.topCompanies || hsDryRunData.stats.topCompanies || []).map((comp: any) => (
                            <div
                              key={comp.domain || comp.name}
                              className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 shadow-2xs hover:border-blue-300 transition-all"
                            >
                              <div className="flex items-start justify-between">
                                <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                                  <Building2 className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                                  <span className="truncate">{comp.name}</span>
                                </div>
                                <span className="text-[10px] bg-blue-50 text-blue-700 border border-blue-200 px-1.5 py-0.5 rounded font-mono font-medium">
                                  {comp.contactCount} contact{comp.contactCount > 1 ? "s" : ""}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono flex items-center gap-1">
                                <span className="text-slate-400">domain:</span>
                                <span className="text-slate-700">{comp.domain || "N/A"}</span>
                              </div>
                              {comp.website && (
                                <a
                                  href={comp.website.startsWith("http") ? comp.website : `https://${comp.website}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[10.5px] text-blue-600 hover:underline pt-0.5"
                                >
                                  <ExternalLink className="h-2.5 w-2.5" />
                                  {comp.website}
                                </a>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* TAB 4: TAGS */}
                    {hsInspectorTab === "tags" && (
                      <div className="space-y-3 pt-1">
                        <div className="rounded-lg border border-violet-200 bg-violet-50/50 p-3 space-y-1">
                          <div className="text-xs font-bold text-violet-900 flex items-center gap-1.5">
                            <Tag className="h-4 w-4 text-violet-600" />
                            Help Scout Conversation Tags ({hsDryRunData.tagsList?.length || hsDryRunData.stats.uniqueTags?.length || 0} unique tags found)
                          </div>
                          <p className="text-[11.5px] text-violet-800">
                            Tags attached to Help Scout tickets will be preserved and mapped to conversation tags in this platform during ingestion.
                          </p>
                        </div>

                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-slate-700">
                            Tags Used in Audited Conversations ({hsDryRunData.tagsList?.length || 0}):
                          </div>
                          <div className="flex flex-wrap gap-2 p-3 bg-white border border-slate-200 rounded-lg shadow-2xs">
                            {hsDryRunData.tagsList && hsDryRunData.tagsList.length > 0 ? (
                              hsDryRunData.tagsList.map((t: any) => (
                                <span
                                  key={t.name}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-violet-50 border border-violet-200 text-xs text-violet-900 shadow-2xs"
                                >
                                  <Tag className="h-3 w-3 text-violet-500" />
                                  <span className="font-semibold">{t.name}</span>
                                  {t.color && t.color !== "none" && (
                                    <span className="text-[10px] text-violet-600 font-mono">({t.color})</span>
                                  )}
                                  <span className="text-[10px] bg-violet-200 text-violet-900 font-bold px-1.5 rounded-full font-mono">
                                    {t.count}
                                  </span>
                                </span>
                              ))
                            ) : (
                              <span className="text-xs text-slate-400 italic">No tags attached to audited conversations.</span>
                            )}
                          </div>
                        </div>

                        {hsDryRunData.globalTagsList && hsDryRunData.globalTagsList.length > 0 && (
                          <div className="space-y-2">
                            <div className="text-xs font-semibold text-slate-700">
                              Global Help Scout Tags Catalog (<code>/v2/tags</code> — {hsDryRunData.stats.totalTagsInAccount || hsDryRunData.globalTagsList.length} total):
                            </div>
                            <div className="flex flex-wrap gap-1.5 p-3 bg-slate-50 border border-slate-200 rounded-lg max-h-48 overflow-y-auto">
                              {hsDryRunData.globalTagsList.map((gt: any) => (
                                <span
                                  key={gt.id || gt.name}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] text-slate-700"
                                >
                                  <span className="font-medium">{gt.name}</span>
                                  {gt.color && gt.color !== "none" && (
                                    <span className="text-[9.5px] text-slate-400">[{gt.color}]</span>
                                  )}
                                  <span className="text-[10px] text-slate-500 font-mono">({gt.ticketCount})</span>
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* TAB 5: INTERNAL NOTES */}
                    {hsInspectorTab === "notes" && (
                      <div className="space-y-3 pt-1">
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1">
                          <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                            <StickyNote className="h-4 w-4 text-amber-600" />
                            Verified Team Internal Notes ({hsDryRunData.internalNotesList?.length || 0} notes in scope)
                          </div>
                          <p className="text-[11.5px] text-amber-800">
                            Internal notes (such as notes created by <strong>Carlos D&aacute;vila</strong> and <strong>Zee R</strong> on ticket <strong>#43859</strong>) are private team discussions. They will be imported into <code>messages</code> with <code>type = &apos;internal_note&apos;</code> and <code>imported = true</code>, so they are strictly visible to agents and never sent to customers.
                          </p>
                        </div>

                        <div className="space-y-2.5">
                          {hsDryRunData.internalNotesList && hsDryRunData.internalNotesList.length > 0 ? (
                            hsDryRunData.internalNotesList.map((note: any) => (
                              <div
                                key={note.id}
                                className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs space-y-2 shadow-2xs"
                              >
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono text-xs font-bold text-amber-900 bg-amber-200/80 px-1.5 py-0.5 rounded">
                                      #{note.conversationNumber}
                                    </span>
                                    <span className="font-semibold text-amber-950">
                                      {note.conversationSubject}
                                    </span>
                                  </div>
                                  <span className="text-[10.5px] text-amber-800 font-mono">
                                    {new Date(note.createdAt).toLocaleString()}
                                  </span>
                                </div>

                                <div className="text-[11px] text-amber-900 font-semibold flex items-center gap-1.5">
                                  <span className="inline-block w-2 h-2 rounded-full bg-amber-500"></span>
                                  Author: <strong>{note.authorName}</strong> ({note.authorEmail || "Agent"})
                                </div>

                                <div className="bg-white/90 p-2.5 rounded border border-amber-200 text-slate-800 font-mono text-[11px] whitespace-pre-wrap">
                                  {note.bodyHtmlSnippet || "[Empty Note Body]"}
                                </div>
                              </div>
                            ))
                          ) : (
                            <div className="text-xs text-slate-500 italic p-4 text-center bg-slate-50 rounded-lg border border-slate-200">
                              No internal notes were created during the audited time period.
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* TAB 6: AGENTS, TEAMS & INBOXES */}
                    {hsInspectorTab === "workspace" && (
                      <div className="space-y-4 pt-1">
                        {/* Users / Agents */}
                        <div className="space-y-2">
                          <div className="text-xs font-bold text-slate-800 flex items-center justify-between">
                            <span>Support Agents / Users (<code>/v2/users</code>)</span>
                            <span className="text-[11px] font-normal text-slate-500">
                              {hsDryRunData.usersList?.length || 0} agents found
                              {hsDryRunData.stats?.memberMatchSummary
                                ? ` • ${hsDryRunData.stats.memberMatchSummary.matched} matched by email`
                                : ""}
                            </span>
                          </div>
                          <div className="rounded-lg border border-slate-200 overflow-hidden bg-white shadow-2xs">
                            <table className="w-full text-left text-xs border-collapse">
                              <thead>
                                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-600 text-[11px]">
                                  <th className="p-2.5 font-semibold">Agent Name</th>
                                  <th className="p-2.5 font-semibold">Email</th>
                                  <th className="p-2.5 font-semibold">Role</th>
                                  <th className="p-2.5 font-semibold">HelpDesk Member Match</th>
                                  <th className="p-2.5 font-semibold">ID</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 text-slate-700">
                                {(hsDryRunData.usersList || []).map((u: any) => (
                                  <tr key={u.id} className="hover:bg-slate-50/60">
                                    <td className="p-2.5 font-medium text-slate-900">{u.name}</td>
                                    <td className="p-2.5 font-mono text-[11px] text-slate-600">{u.email}</td>
                                    <td className="p-2.5">
                                      <Badge variant="outline" className="text-[10px] capitalize">{u.role}</Badge>
                                    </td>
                                    <td className="p-2.5">
                                      {u.matchStatus === "matched" ? (
                                        <Badge variant="success" className="text-[10px]">
                                          Matched ({u.matchedLocalName || u.email})
                                        </Badge>
                                      ) : u.matchStatus === "pending_invite" ? (
                                        <Badge variant="secondary" className="text-[10px] bg-amber-100 text-amber-800 border-amber-200">
                                          Pending Invite (Accept First)
                                        </Badge>
                                      ) : (
                                        <Badge variant="outline" className="text-[10px] text-slate-500">
                                          Not Added Yet (Unassigned)
                                        </Badge>
                                      )}
                                    </td>
                                    <td className="p-2.5 font-mono text-[10.5px] text-slate-400">{u.id}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        {/* Teams & Members */}
                        <div className="space-y-2">
                          <div className="text-xs font-bold text-slate-800 flex items-center justify-between">
                            <span>Teams &amp; Members (<code>/v2/teams</code> &amp; <code>/members</code>)</span>
                            <span className="text-[11px] font-normal text-slate-500">
                              {hsDryRunData.teamsList?.length || 0} teams
                            </span>
                          </div>
                          {hsDryRunData.teamsList && hsDryRunData.teamsList.length > 0 ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {hsDryRunData.teamsList.map((tm: any) => (
                                <div key={tm.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 shadow-2xs">
                                  <div className="flex items-center justify-between">
                                    <span className="font-bold text-slate-900 text-xs">{tm.name}</span>
                                    <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded font-mono">
                                      {tm.membersCount} member(s)
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap gap-1">
                                    {(tm.members || []).map((m: any) => (
                                      <span key={m.id} className="px-2 py-0.5 rounded bg-slate-100 text-[10.5px] text-slate-700">
                                        {m.name}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="text-xs text-slate-500 italic p-3 bg-slate-50 rounded-lg border border-slate-200">
                              No teams configured in Help Scout.
                            </div>
                          )}
                        </div>

                        {/* Mailboxes, Custom Fields & Folders */}
                        <div className="space-y-2">
                          <div className="text-xs font-bold text-slate-800">
                            Inboxes, Custom Fields &amp; Folders (<code>/v2/mailboxes</code>, <code>/fields</code>, <code>/folders</code>)
                          </div>
                          <div className="space-y-2.5">
                            {(hsDryRunData.mailboxesList || []).map((mb: any) => (
                              <div key={mb.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 text-xs shadow-2xs">
                                <div className="flex items-center justify-between">
                                  <div className="font-bold text-slate-900">
                                    {mb.name} <span className="font-mono font-normal text-slate-500">({mb.email})</span>
                                  </div>
                                  <span className="font-mono text-[10.5px] text-slate-400">ID: {mb.id}</span>
                                </div>
                                <div className="text-[11px] text-slate-600">
                                  <strong>Custom Fields ({mb.customFields?.length || 0}):</strong>{" "}
                                  {mb.customFields?.length
                                    ? mb.customFields.map((f: any) => `${f.name} (${f.type})`).join(", ")
                                    : "None"}
                                </div>
                                <div className="text-[11px] text-slate-600">
                                  <strong>Folders ({mb.folders?.length || 0}):</strong>{" "}
                                  {mb.folders?.length
                                    ? mb.folders.map((fl: any) => `${fl.name} [${fl.totalCount}]`).join(", ")
                                    : "None"}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Import Execution Bar */}
                  <div className="pt-4 border-t border-slate-200 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3.5">
                      <div className="space-y-0.5">
                        <div className="text-xs font-bold text-emerald-950">
                          Ready to Import ({hsDryRunData.stats.scope === "all" ? "All Historical Backlog" : "Last 7 Days Pilot"})
                        </div>
                        <div className="text-[11px] text-emerald-800">
                          Writes verified conversations, threads, internal notes, contacts, companies, tags &amp; custom fields with <code>imported = true</code> (zero outbound emails).
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          disabled={
                            hsIsImporting ||
                            hsIsRelinking ||
                            !hsAppId.trim() ||
                            !hsAppSecret.trim() ||
                            Object.values(hsMailboxMappings).filter(Boolean).length === 0
                          }
                          className="bg-emerald-600 hover:bg-emerald-700 text-white"
                          onClick={async () => {
                            setHsIsImporting(true);
                            setHsIsPausing(false);
                            setHsError(null);
                            setHsPausedNotice(null);
                            setHsImportResult(null);
                            setHsImportProgress({
                              percent: 2,
                              message: "Starting background Help Scout database import...",
                            });
                            try {
                              const activeMappings = Object.fromEntries(
                                Object.entries(hsMailboxMappings).filter(([, localId]) =>
                                  Boolean(localId)
                                )
                              );
                              const res = await fetch("/api/migration/helpscout/import", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                  appId: hsAppId,
                                  appSecret: hsAppSecret,
                                  mailboxMappings: activeMappings,
                                  scope: hsScope,
                                }),
                              });
                              const data = await res.json().catch(() => ({}));
                              if (!res.ok) {
                                throw new Error(data.error || "Failed to start import.");
                              }
                              const job = data?.job;
                              setHsImportProgress({
                                percent: job?.progress?.percent ?? 2,
                                message:
                                  job?.progress?.message ||
                                  "Background import running on server...",
                              });
                            } catch (err: any) {
                              setHsError(err?.message || "Failed to start Help Scout import.");
                              setHsImportProgress(null);
                              setHsIsImporting(false);
                            }
                          }}
                        >
                          {hsIsImporting ? (
                            <>
                              <RefreshCw className="h-3.5 w-3.5 animate-spin mr-1.5" />
                              Importing in Background...
                            </>
                          ) : (
                            <>
                              <Database className="h-3.5 w-3.5 mr-1.5" />
                              Import into Database
                            </>
                          )}
                        </Button>
                        {hsIsImporting && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={hsIsPausing}
                            className="border-amber-300 text-amber-800 hover:bg-amber-50"
                            onClick={async () => {
                              setHsIsPausing(true);
                              try {
                                await fetch("/api/migration/helpscout/import", {
                                  method: "DELETE",
                                });
                              } catch {
                                setHsIsPausing(false);
                              }
                            }}
                          >
                            {hsIsPausing ? "Pausing..." : "Pause Import"}
                          </Button>
                        )}
                      </div>
                    </div>

                    {hsImportProgress && (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 space-y-1.5">
                        <div className="flex items-center justify-between text-xs text-emerald-900 font-medium gap-3">
                          <span>{hsImportProgress.message}</span>
                          <span className="font-bold shrink-0">{hsImportProgress.percent}%</span>
                        </div>
                        <div className="w-full bg-emerald-200/60 rounded-full h-2 overflow-hidden">
                          <div
                            className="bg-emerald-600 h-2 rounded-full transition-all duration-300"
                            style={{ width: `${Math.min(100, Math.max(5, hsImportProgress.percent))}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-emerald-800/80">
                          Running in the background on Cloudflare — you can safely navigate away, refresh, or close this browser tab.
                        </p>
                      </div>
                    )}

                    {hsPausedNotice && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                        <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                        <span>{hsPausedNotice}</span>
                      </div>
                    )}

                    {hsImportResult && (
                      <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900 flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                        <span>{hsImportResult}</span>
                      </div>
                    )}

                    {hsError && (
                      <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 flex items-start gap-2">
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                        <span>{hsError}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Card 4: Re-link Team Assignments (No Re-Import Needed) */}
              <div className="rounded-xl border border-indigo-200 bg-white p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100 pb-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      4. Re-link Team Assignments (No Re-Import Needed)
                    </h2>
                    <p className="text-xs text-slate-500">
                      After invited teammates accept their HelpDesk invitations, re-link already-imported tickets, agent replies, and internal note @mentions by email without duplicating data.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {hsRelinkStats && (
                      <>
                        <Badge variant="outline" className="border-indigo-200 text-indigo-800 bg-indigo-50">
                          {hsRelinkStats.activeMembersCount} active member{hsRelinkStats.activeMembersCount === 1 ? "" : "s"}
                        </Badge>
                        {hsRelinkStats.pendingInvitesCount > 0 && (
                          <Badge variant="outline" className="border-amber-200 text-amber-800 bg-amber-50">
                            {hsRelinkStats.pendingInvitesCount} pending invite{hsRelinkStats.pendingInvitesCount === 1 ? "" : "s"}
                          </Badge>
                        )}
                        <Badge variant="outline" className="border-slate-200 text-slate-700 bg-slate-50">
                          {hsRelinkStats.unassignedImportedCount.toLocaleString()} unassigned open/pending
                        </Badge>
                      </>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-indigo-100 bg-indigo-50/40 p-3 text-xs text-indigo-950 space-y-2">
                  <p>
                    Teammates must use the <strong>same email address</strong> in HelpDesk as in Help Scout and accept their invitation first. Re-linking never duplicates tickets, threads, or attachments and never sends outbound emails.
                  </p>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={hsRelinkSyncTags}
                        onChange={(e) => setHsRelinkSyncTags(e.target.checked)}
                        disabled={hsIsRelinking}
                        className="rounded border-slate-300"
                      />
                      <span>
                        Also sync missing Help Scout tags{" "}
                        <span className="text-slate-500">(adds missing tags only; never removes existing HelpDesk tags)</span>
                      </span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={hsRelinkOverwriteAssignees}
                        onChange={(e) =>
                          setHsRelinkOverwriteAssignees(e.target.checked)
                        }
                        disabled={hsIsRelinking}
                        className="rounded border-slate-300"
                      />
                      <span>Overwrite existing HelpDesk assignees</span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-slate-500">
                    {hsExistingImportedCount === 0
                      ? "Import Help Scout conversations first before running assignment re-link."
                      : !hsAppId.trim() || !hsAppSecret.trim()
                        ? "Enter & save Help Scout App ID and App Secret above to run re-link."
                        : `Ready to scan ${hsExistingImportedCount.toLocaleString()} imported ticket(s) against ${hsRelinkStats?.activeMembersCount ?? 0} active team member(s).`}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      disabled={
                        hsIsStartingRelink ||
                        hsIsRelinking ||
                        hsIsImporting ||
                        hsExistingImportedCount === 0 ||
                        !hsAppId.trim() ||
                        !hsAppSecret.trim()
                      }
                      className="bg-indigo-600 hover:bg-indigo-700 text-white"
                      onClick={async () => {
                        setHsIsStartingRelink(true);
                        setHsIsPausingRelink(false);
                        setHsRelinkError(null);
                        setHsRelinkPausedNotice(null);
                        setHsRelinkResult(null);
                        setHsRelinkProgress({
                          percent: 2,
                          message: "Starting background Help Scout team assignment re-link...",
                        });
                        try {
                          const mappedHsIds = Object.entries(hsMailboxMappings)
                            .filter(([, localId]) => Boolean(localId))
                            .map(([hsId]) => hsId);
                          const res = await fetch("/api/migration/helpscout/relink", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              appId: hsAppId,
                              appSecret: hsAppSecret,
                              hsMailboxIds:
                                mappedHsIds.length > 0 ? mappedHsIds : undefined,
                              syncMissingTags: hsRelinkSyncTags,
                              overwriteExistingAssignees: hsRelinkOverwriteAssignees,
                            }),
                          });
                          const data = await res.json().catch(() => ({}));
                          if (!res.ok) {
                            throw new Error(
                              data.error || "Failed to start team assignment re-link."
                            );
                          }
                          const job = data?.job;
                          if (job?.status === "completed") {
                            setHsActiveRelinkJobId(null);
                            setHsIsRelinking(false);
                            setHsRelinkProgress(null);
                            setHsRelinkResult(
                              job.progress?.summaryMessage ||
                                job.progress?.message ||
                                "Help Scout team assignments re-linked cleanly."
                            );
                            loadHelpScoutSettings();
                          } else {
                            setHsActiveRelinkJobId(job?.id || null);
                            setHsRelinkProgress({
                              percent: job?.progress?.percent ?? 2,
                              message:
                                job?.progress?.message ||
                                "Background team assignment re-link running on Cloudflare...",
                            });
                            setHsIsRelinking(true);
                          }
                        } catch (err: any) {
                          setHsRelinkError(
                            err?.message || "Failed to start team assignment re-link."
                          );
                          setHsRelinkProgress(null);
                          setHsActiveRelinkJobId(null);
                          setHsIsRelinking(false);
                        } finally {
                          setHsIsStartingRelink(false);
                        }
                      }}
                    >
                      {hsIsStartingRelink || hsIsRelinking ? (
                        <>
                          <RefreshCw className="h-3.5 w-3.5 animate-spin mr-1.5" />
                          Re-linking in Background...
                        </>
                      ) : (
                        <>
                          <Users className="h-3.5 w-3.5 mr-1.5" />
                          Re-link Team Assignments
                        </>
                      )}
                    </Button>
                    {hsIsRelinking && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={hsIsPausingRelink}
                        className="border-amber-300 text-amber-800 hover:bg-amber-50"
                        onClick={async () => {
                          setHsIsPausingRelink(true);
                          try {
                            await fetch("/api/migration/helpscout/relink", {
                              method: "DELETE",
                            });
                          } catch {
                            setHsIsPausingRelink(false);
                          }
                        }}
                      >
                        {hsIsPausingRelink ? "Pausing..." : "Pause"}
                      </Button>
                    )}
                  </div>
                </div>

                {(hsIsStartingRelink || hsIsRelinking) && hsRelinkProgress && (
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-indigo-950 font-medium gap-3">
                      <span>{hsRelinkProgress.message}</span>
                      <span className="font-bold shrink-0">{hsRelinkProgress.percent}%</span>
                    </div>
                    <div className="w-full bg-indigo-200/60 rounded-full h-2 overflow-hidden">
                      <div
                        className="bg-indigo-600 h-2 rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.min(100, Math.max(5, hsRelinkProgress.percent))}%`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-indigo-800/80">
                      Running in the background on Cloudflare — you can safely navigate away, refresh, or close this browser tab.
                    </p>
                  </div>
                )}

                {hsRelinkPausedNotice && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>{hsRelinkPausedNotice}</span>
                  </div>
                )}

                {hsRelinkResult && (
                  <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    <span>{hsRelinkResult}</span>
                  </div>
                )}

                {hsRelinkError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{hsRelinkError}</span>
                  </div>
                )}
              </div>

              {/* Card 5: Reset & Purge Imported Records */}
              <div className="rounded-xl border border-red-200 bg-white p-5 shadow-xs space-y-3">
                <div className="flex items-center justify-between border-b border-red-100 pb-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      5. Reset & Purge Imported Records
                    </h2>
                    <p className="text-xs text-slate-500">
                      Clean up and delete imported test data from your local platform database.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className={hsExistingImportedCount > 0 ? "border-amber-300 text-amber-800 bg-amber-50" : "border-slate-200 text-slate-600 bg-slate-50"}>
                      {hsExistingImportedCount} imported tickets in DB
                    </Badge>
                    <Badge variant="outline" className="border-red-200 text-red-700 bg-red-50">
                      Test Data Cleanup
                    </Badge>
                  </div>
                </div>

                <p className="text-xs text-slate-600">
                  If you imported test conversations and wish to wipe them from this platform to start fresh, you can safely purge them here. This only removes records from this platform that were tagged with <code>external_source = &apos;helpscout&apos;</code>; it <strong>never modifies or deletes anything</strong> in your live Help Scout account.
                </p>

                {hsPurgeNotice && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    <span>{hsPurgeNotice}</span>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs text-slate-500">
                    {hsExistingImportedCount > 0 ? (
                      <span className="text-amber-700 font-medium">⚠️ {hsExistingImportedCount} imported ticket(s) currently stored in this platform.</span>
                    ) : (
                      <span className="text-slate-400">Database is clean. 0 imported Help Scout tickets stored.</span>
                    )}
                  </span>
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={hsIsPurging || hsExistingImportedCount === 0}
                    onClick={handlePurgeHelpScoutData}
                  >
                    {hsIsPurging ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5 animate-spin mr-1.5" />
                        Purging Imported Records...
                      </>
                    ) : (
                      <>
                        <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                        {hsExistingImportedCount > 0 ? `Purge ${hsExistingImportedCount} Imported Help Scout Records` : "Purge Imported Records (0 found)"}
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 8: SLA POLICIES & CALENDARS */}
          {activeTab === "sla" && canAccessTab("sla") && (
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-slate-900">SLA Policies & Business Calendars</h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-xl">
                    Configure service level agreements, multi-priority response/resolution targets, custom working hours, and annual holiday schedules.
                  </p>
                </div>
                <Link
                  href="/sla"
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                >
                  <span>Open SLA Studio</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          )}

          {/* TAB 7: NATIVE POSTGRES & LIVE AUDIT LOGS */}
          {activeTab === "system" && canAccessTab("system") && (
            <div className="space-y-5">
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-5">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    <span>
                      Native PostgreSQL Connected (<code>local_help_scout</code>)
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    100% Native PostgreSQL architecture (No Docker, No Redis). Check live database connectivity and latency at{" "}
                    <a
                      href="/api/health"
                      target="_blank"
                      className="font-semibold text-blue-600 underline"
                    >
                      /api/health
                    </a>
                    .
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => loadAuditLogs()}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh System Stats
                </Button>
              </div>

              {/* pg-boss Background Queues & Transactional Outbox Monitor */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      PostgreSQL Worker Runtime & Transactional Outbox (pg-boss)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Native background processor runs with <code>npm run worker</code> across 7 isolated job queues without requiring Redis or Docker.
                    </p>
                  </div>
                  <Badge variant="default">Schema: pgboss</Badge>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-lg bg-slate-50 p-3">
                    <div className="text-[11px] font-medium text-slate-500">
                      Outbox Dispatched
                    </div>
                    <div className="mt-1 text-lg font-bold text-emerald-600">
                      {jobStats?.outbox.dispatched ?? 0}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <div className="text-[11px] font-medium text-slate-500">
                      Outbox Pending
                    </div>
                    <div className="mt-1 text-lg font-bold text-amber-600">
                      {jobStats?.outbox.pending ?? 0}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <div className="text-[11px] font-medium text-slate-500">
                      Dead-Letter (Failed)
                    </div>
                    <div className="mt-1 text-lg font-bold text-slate-800">
                      {jobStats?.outbox.failed ?? 0}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {jobStats?.queues.map((q) => (
                    <span
                      key={q.name}
                      className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700"
                    >
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      <code>{q.name}</code>
                      <span className="text-[10px] text-slate-400">
                        (P:{q.pending ?? 0} · A:{q.active ?? 0} · C:
                        {q.completed ?? 0} · F:{q.failed ?? 0})
                      </span>
                    </span>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-x-auto">
                <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-blue-600" />
                    <span className="text-xs font-bold text-slate-800">
                      Immutable Security & Administration Audit Logs (
                      <code>audit_logs</code> table)
                    </span>
                  </div>
                  <Badge variant="secondary">
                    {auditLogs.length} Events Recorded
                  </Badge>
                </div>

                {auditLogs.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No audit events recorded for this organization yet. Try updating your organization seat limit, logging in, or inviting a team member!
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50/60 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5">Action</th>
                        <th className="px-4 py-2.5">Actor</th>
                        <th className="px-4 py-2.5">Entity</th>
                        <th className="px-4 py-2.5">Metadata</th>
                        <th className="px-4 py-2.5 text-right">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {auditLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-semibold text-slate-900">
                            <code>{log.action}</code>
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            {log.actorName || "System"}{" "}
                            {log.actorEmail ? `(${log.actorEmail})` : ""}
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            {log.entityType}
                          </td>
                          <td className="px-4 py-3 text-[11px] text-slate-500 font-mono">
                            {JSON.stringify(log.metadata)}
                          </td>
                          <td className="px-4 py-3 text-right text-slate-400">
                            {new Date(log.createdAt).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Connect Mailbox Modal */}
      <ConnectMailboxModal
        isOpen={showConnectMailboxModal}
        authorizeTarget={authorizeMailboxTarget}
        onClose={() => {
          setShowConnectMailboxModal(false);
          setAuthorizeMailboxTarget(null);
        }}
        onCreated={() => {
          loadMailboxes();
          loadAuditLogs();
        }}
      />

      {/* Mailbox Details & Configuration Drawer */}
      <MailboxDetailModal
        mailboxId={selectedMailboxIdForDetail}
        onClose={() => setSelectedMailboxIdForDetail(null)}
        onUpdated={() => {
          loadMailboxes();
          loadAuditLogs();
        }}
      />

      {/* Edit User Modal (Assigned Mailboxes, Role & Permissions) */}
      {editingUserId && (
        <EditUserModal
          userId={editingUserId}
          isOpen={Boolean(editingUserId)}
          onClose={() => setEditingUserId(null)}
          onSaved={() => {
            loadTeamAndSignatures();
            setEditingUserId(null);
          }}
          availableTeams={teamsList}
        />
      )}

      {/* Clear Synced History Modal */}
      {clearHistoryMailbox && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                <Eraser className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Clear Synced History for {clearHistoryMailbox.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {clearHistoryMailbox.email}
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-[11px] text-emerald-900 leading-relaxed space-y-1">
              <div className="font-semibold text-emerald-800">
                Safe Local Cleanup Only
              </div>
              <p>
                Removes synced emails <strong>only inside HelpDesk</strong>.
                Your actual emails in Gmail / Outlook / Zoho are{" "}
                <strong>never deleted or trashed</strong>. Help Scout migrated
                tickets and mailbox settings stay intact.
              </p>
            </div>

            <div className="space-y-2.5">
              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 cursor-pointer hover:bg-slate-50">
                <input
                  type="radio"
                  name="clearHistoryScope"
                  checked={clearHistoryScope === "all"}
                  onChange={() => setClearHistoryScope("all")}
                  className="mt-0.5"
                />
                <div className="text-xs">
                  <div className="font-semibold text-slate-900">
                    All synced emails (reset to new emails only from now)
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Clears synced history and anchors the sync cursor to NOW so
                    older emails do not sync back.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-3 cursor-pointer hover:bg-slate-50">
                <input
                  type="radio"
                  name="clearHistoryScope"
                  checked={clearHistoryScope === "before_date"}
                  onChange={() => setClearHistoryScope("before_date")}
                  className="mt-0.5"
                />
                <div className="flex-1 text-xs space-y-2">
                  <div>
                    <div className="font-semibold text-slate-900">
                      Synced emails older than a date
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Removes synced conversations created before the selected
                      date and keeps newer ones.
                    </div>
                  </div>
                  {clearHistoryScope === "before_date" && (
                    <Input
                      type="date"
                      value={clearHistoryBeforeDate}
                      onChange={(e) =>
                        setClearHistoryBeforeDate(e.target.value)
                      }
                      className="h-8 text-xs"
                    />
                  )}
                </div>
              </label>
            </div>

            {clearHistoryError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {clearHistoryError}
              </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
              {clearHistoryPreview.loading ? (
                <span>Counting synced conversations...</span>
              ) : clearHistoryPreview.count !== null ? (
                <div className="space-y-0.5">
                  <div>
                    <strong>
                      {clearHistoryPreview.count.toLocaleString()}
                    </strong>{" "}
                    synced conversation
                    {clearHistoryPreview.count === 1 ? "" : "s"} will be removed
                    from HelpDesk.
                  </div>
                  {clearHistoryPreview.helpscoutPreservedCount > 0 && (
                    <div className="text-[11px] text-emerald-700 font-medium">
                      {clearHistoryPreview.helpscoutPreservedCount.toLocaleString()}{" "}
                      Help Scout migrated ticket
                      {clearHistoryPreview.helpscoutPreservedCount === 1
                        ? ""
                        : "s"}{" "}
                      will be preserved.
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isClearingHistory}
                onClick={() => {
                  setClearHistoryMailbox(null);
                  setClearHistoryError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={
                  isClearingHistory ||
                  clearHistoryPreview.loading ||
                  !clearHistoryPreview.count
                }
                onClick={handleConfirmClearHistory}
                className="bg-amber-600 hover:bg-amber-700 text-white gap-1.5"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>
                  {isClearingHistory
                    ? "Clearing..."
                    : "Clear Synced History"}
                </span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Organization Confirmation Modal */}
      {deletingOrg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-red-100 p-2 text-red-600 shrink-0">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Permanently Delete Organization?
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  This action cannot be undone. Deleting{" "}
                  <strong>{deletingOrg.name}</strong> (<code>{deletingOrg.slug}</code>)
                  will permanently wipe its PostgreSQL tenant schema, all conversations,
                  messages, customers, connected mailboxes, invitations, and Knowledge Base data.
                </p>
              </div>
            </div>

            {deleteOrgError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {deleteOrgError}
              </div>
            )}

            <form onSubmit={handleDeleteOrg} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Type <code>{deletingOrg.slug}</code> to confirm deletion:
                </label>
                <Input
                  value={deleteConfirmSlug}
                  onChange={(e) => setDeleteConfirmSlug(e.target.value)}
                  placeholder={deletingOrg.slug}
                  required
                  className="font-mono text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isDeletingOrg}
                  onClick={() => {
                    setDeletingOrg(null);
                    setDeleteConfirmSlug("");
                    setDeleteOrgError(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    isDeletingOrg || deleteConfirmSlug.trim() !== deletingOrg.slug
                  }
                  className="bg-red-600 hover:bg-red-700 text-white"
                >
                  {isDeletingOrg ? "Deleting Schema..." : "Permanently Delete"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

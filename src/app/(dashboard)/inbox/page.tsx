"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CornerDownRight,
  Download,
  Eye,
  FileText,
  Flag,
  Forward,
  GitMerge,
  Inbox,
  Link2,
  Mail,
  MessageSquarePlus,
  MoreHorizontal,
  Paperclip,
  Plus,
  Reply,
  Search,
  Send,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Undo2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { cn, getInitials } from "@/lib/utils";
import {
  getCached,
  invalidateCached,
  setCached,
} from "@/lib/client-cache";
import {
  MESSAGE_TYPES,
  SYSTEM_DEFAULTS,
  type ConversationPriority,
  type ConversationStatus,
} from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  ConversationStatusBadge,
  PriorityBadge,
} from "@/components/layout/status-badge";
import { SlaBadge } from "@/components/sla/sla-badge";
import { useConversationPresence, useRealtimeStream } from "@/hooks/use-realtime";
import { useWorkspace } from "@/components/providers/workspace-provider";
import { TiptapEditor } from "@/components/composer/tiptap-editor";
import { RecipientEmailInput } from "@/components/composer/recipient-email-input";
import { SavedRepliesDialog } from "@/components/composer/saved-replies-dialog";
import { KbArticlePicker } from "@/components/composer/kb-article-picker";
import { TrafficCopBanner } from "@/components/composer/traffic-cop-banner";
import { RecipientPicker } from "@/components/composer/recipient-picker";
import { CustomerContextSidebar } from "@/components/customer/customer-context-sidebar";
import {
  AssigneePicker,
  type AssignableAgent,
} from "@/components/assignee/assignee-picker";
import {
  AttachmentPreviewModal,
  type PreviewableAttachment,
} from "@/components/inbox/attachment-preview-modal";
import { sanitizeEmailHtml } from "@/lib/security/sanitize-html";

interface LiveConversationItem {
  id: string;
  number: number;
  mailboxId: string;
  mailboxName?: string;
  mailboxEmail?: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerAvatar?: string | null;
  customerCompany?: string | null;
  customerTitle?: string | null;
  customerTotalConversations?: number;
  assignedUserId?: string | null;
  assignedUserName?: string | null;
  assignedUserEmail?: string | null;
  assignedTeamId?: string | null;
  assignedTeamName?: string | null;
  status: string;
  state: string;
  priority: string;
  subject: string;
  preview: string;
  threadsCount: number;
  hasAttachments: boolean;
  isStarred: boolean;
  isReadByAgent: boolean;
  lastReplyAt: string;
  lastReplyFrom: string;
  customerWaitingSince: string | null;
  createdAt: string;
  tags: Array<{ id: string; name: string; color: string }>;
  customFields?: Array<{ fieldId?: string; externalId?: string; name: string; value: string; text?: string }>;
  imported?: boolean;
  sla?: {
    status: string;
    calculatedStatus: string;
    remainingMinutes: number;
    dueAt: string | null;
    activeTarget: string | null;
    isBreached: boolean;
    pausedAt: string | null;
  } | null;
}

interface LiveMessageItem {
  id: string;
  conversationId: string;
  type: string;
  subtype?: string | null;
  state: string;
  actionType?: string | null;
  actionData?: Record<string, unknown> | null;
  fromName: string;
  fromEmail: string;
  bodyHtml: string;
  bodyText: string;
  hasAttachments: boolean;
  isFirst: boolean;
  sendStatus?: string | null;
  scheduledAt?: string | null;
  scheduledJobId?: string | null;
  createdAt: string;
  attachments: Array<{
    id: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    signedUrl: string;
    isInline: boolean;
  }>;
}

function formatWaitingTime(dateString?: string | null): string {
  if (!dateString) return "Just now";
  const d = new Date(dateString);
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 172800) return "Yesterday";
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function formatScheduledTime(dateString?: string | null): string {
  if (!dateString) return "";
  const d = new Date(dateString);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function SharedInboxPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeFolder = searchParams.get("folder") ?? "unassigned";
  const activeMailbox = searchParams.get("mailbox") ?? "all";
  const activeTag = searchParams.get("tag") ?? "";
  const activeViewId = searchParams.get("viewId") ?? "";
  const urlQuery = searchParams.get("q") ?? "";
  const urlConversationId = searchParams.get("conversationId");
  const isComposeNewParam = searchParams.get("compose") === "new";

  const [selectedId, setSelectedId] = React.useState<string | null>(
    urlConversationId
  );
  const [copiedTicketLink, setCopiedTicketLink] = React.useState(false);

  React.useEffect(() => {
    setCopiedTicketLink(false);
  }, [selectedId]);

  const selectConversation = React.useCallback(
    (id: string | null) => {
      setSelectedId(id);
      const nextParams = new URLSearchParams(searchParams.toString());
      if (id) {
        nextParams.set("conversationId", id);
      } else {
        nextParams.delete("conversationId");
      }
      const qs = nextParams.toString();
      router.replace(qs ? `/inbox?${qs}` : "/inbox", { scroll: false });
    },
    [router, searchParams]
  );

  React.useEffect(() => {
    if (urlConversationId) {
      setSelectedId(urlConversationId);
    }
  }, [urlConversationId]);

  const [replyToast, setReplyToast] = React.useState<{
    conversationId: string;
    conversationNumber?: number;
    customerName?: string;
    subject?: string;
    preview?: string;
    assignedUserId?: string | null;
  } | null>(null);

  React.useEffect(() => {
    if (!replyToast) return;
    const t = setTimeout(() => setReplyToast(null), 10000);
    return () => clearTimeout(t);
  }, [replyToast]);
  const [conversationsList, setConversationsList] = React.useState<LiveConversationItem[]>([]);
  const [isLoadingList, setIsLoadingList] = React.useState(true);
  const [currentPage, setCurrentPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [totalConversations, setTotalConversations] = React.useState(0);
  const [totalPages, setTotalPages] = React.useState(1);
  const [selectedConversation, setSelectedConversation] = React.useState<LiveConversationItem | null>(null);
  const [selectedMessages, setSelectedMessages] = React.useState<LiveMessageItem[]>([]);
  const [isLoadingDetail, setIsLoadingDetail] = React.useState(false);

  // Logged-in agent & mailboxes shared via WorkspaceProvider; team members & tags loaded once
  const {
    currentUser: workspaceUser,
    mailboxes: availableMailboxes,
  } = useWorkspace();
  const currentUser = React.useMemo(
    () =>
      workspaceUser
        ? {
          id: workspaceUser.id,
          name: workspaceUser.name,
          email: workspaceUser.email,
        }
        : null,
    [workspaceUser]
  );
  const [assignableAgents, setAssignableAgents] = React.useState<AssignableAgent[]>([]);
  const [availableTags, setAvailableTags] = React.useState<
    Array<{ id: string; name: string; color: string }>
  >([]);

  // Multi-selection & Bulk Actions
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [focusedIndex, setFocusedIndex] = React.useState<number>(0);
  const [searchQuery, setSearchQuery] = React.useState(urlQuery);
  const [showSideListInDetail, setShowSideListInDetail] = React.useState(false);

  // Sync URL ?q= parameter into local search box
  React.useEffect(() => {
    setSearchQuery(urlQuery);
  }, [urlQuery]);

  // New Outbound Conversation Modal state (?compose=new or + button)
  const [showNewComposeModal, setShowNewComposeModal] = React.useState(false);
  const [newConvMailboxId, setNewConvMailboxId] = React.useState("");
  const [newConvToEmail, setNewConvToEmail] = React.useState("");
  const [newConvCcEmails, setNewConvCcEmails] = React.useState<string[]>([]);
  const [newConvBccEmails, setNewConvBccEmails] = React.useState<string[]>([]);
  const [showNewConvCc, setShowNewConvCc] = React.useState(false);
  const [showNewConvBcc, setShowNewConvBcc] = React.useState(false);
  const [newConvCustomerName, setNewConvCustomerName] = React.useState("");
  const [newConvSubject, setNewConvSubject] = React.useState("");
  const [newConvBodyHtml, setNewConvBodyHtml] = React.useState("");
  const [newConvBodyText, setNewConvBodyText] = React.useState("");
  const [newConvStatus, setNewConvStatus] = React.useState<"open" | "pending" | "closed">("open");
  const [isCreatingConv, setIsCreatingConv] = React.useState(false);

  React.useEffect(() => {
    if (isComposeNewParam) {
      setShowNewComposeModal(true);
    }
  }, [isComposeNewParam]);

  const notifyCountsChanged = React.useCallback(() => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("inbox:refresh-counts"));
    }
  }, []);

  const loadTags = React.useCallback((options?: { force?: boolean }) => {
    if (options?.force) {
      invalidateCached("tags_list");
    } else {
      const cached = getCached<Array<{ id: string; name: string; color: string }>>("tags_list", 60_000);
      if (cached) {
        setAvailableTags(cached.data);
        if (cached.isFresh) return;
      }
    }
    fetch("/api/tags")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.tags)) {
          setCached("tags_list", data.tags);
          setAvailableTags(data.tags);
        }
      })
      .catch(() => { });
  }, []);

  // Sync default compose mailbox from shared WorkspaceProvider
  React.useEffect(() => {
    if (availableMailboxes.length > 0) {
      setNewConvMailboxId((prev) =>
        prev || (activeMailbox !== "all" ? activeMailbox : availableMailboxes[0].id)
      );
    }
  }, [availableMailboxes, activeMailbox]);

  // Load assignable members & tags ONCE on mount (SWR cached)
  React.useEffect(() => {
    const cachedAgents = getCached<
      Array<{ userId: string; name: string; email: string; image?: string | null; roleName?: string }>
    >("team_members_list", 60_000);
    if (cachedAgents) {
      setAssignableAgents(cachedAgents.data);
    }
    if (!cachedAgents || !cachedAgents.isFresh) {
      fetch("/api/team/members")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (Array.isArray(data?.activeMembers)) {
            const mapped = data.activeMembers.map((m: Record<string, unknown>) => ({
              userId: String(m.userId || ""),
              name: String(m.name || "Agent"),
              email: String(m.email || ""),
              image: m.image ? String(m.image) : null,
              roleName: m.roleName ? String(m.roleName) : undefined,
            }));
            setCached("team_members_list", mapped);
            setAssignableAgents(mapped);
          }
        })
        .catch(() => { });
    }

    loadTags();
  }, [loadTags]);

  // Composer state (Phase 6: Rich-text, drafts, templates, recipients)
  const [composerMode, setComposerMode] = React.useState<"reply" | "note" | null>(null);
  const [replyHtml, setReplyHtml] = React.useState("");
  const [replyText, setReplyText] = React.useState("");
  const [ccEmails, setCcEmails] = React.useState<string[]>([]);
  const [bccEmails, setBccEmails] = React.useState<string[]>([]);
  const [statusOnSend, setStatusOnSend] = React.useState<"closed" | "pending" | "open">("closed");
  const [isSavedRepliesOpen, setIsSavedRepliesOpen] = React.useState(false);
  const [isKbPickerOpen, setIsKbPickerOpen] = React.useState(false);
  const [draftLastSaved, setDraftLastSaved] = React.useState<Date | null>(null);
  const [isDraftRestored, setIsDraftRestored] = React.useState(false);
  const [isSendingReply, setIsSendingReply] = React.useState(false);
  const [pendingSendMsgId, setPendingSendMsgId] = React.useState<string | null>(null);
  const [undoCountdown, setUndoCountdown] = React.useState<number | null>(null);
  const [hasCollisionReply, setHasCollisionReply] = React.useState(false);
  const [collisionAgentName, setCollisionAgentName] = React.useState<string | null>(null);
  const [isFollowing, setIsFollowing] = React.useState(false);
  const composerRef = React.useRef<HTMLDivElement | null>(null);

  // Feature 5: Multi-agent draft awareness & optimistic versioning
  const [activeOtherDrafts, setActiveOtherDrafts] = React.useState<
    Array<{
      id: string;
      userId: string;
      userName?: string | null;
      userEmail?: string | null;
      userImage?: string | null;
      draftType: string;
      version: number;
      updatedAt: string;
    }>
  >([]);
  const [draftVersion, setDraftVersion] = React.useState<number>(1);
  const [draftConflict, setDraftConflict] = React.useState<{
    serverVersion: number;
    serverDraft: any;
  } | null>(null);

  // Feature 6: Scheduled send state
  const [scheduledSendAt, setScheduledSendAt] = React.useState<string | null>(null);
  const [isScheduleMenuOpen, setIsScheduleMenuOpen] = React.useState(false);
  const [customScheduleInput, setCustomScheduleInput] = React.useState("");
  const scheduleMenuRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (composerMode && composerRef.current) {
      composerRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [composerMode]);

  // Interactive dropdown menu states in detail & bulk views
  const [openStatusMenu, setOpenStatusMenu] = React.useState(false);
  const [openAssigneeMenu, setOpenAssigneeMenu] = React.useState(false);
  const [openPriorityMenu, setOpenPriorityMenu] = React.useState(false);
  const [openTagMenu, setOpenTagMenu] = React.useState(false);
  const [newTagInput, setNewTagInput] = React.useState("");
  const [openBulkAssignMenu, setOpenBulkAssignMenu] = React.useState(false);

  // Merge Conversation Modal state (Phase 6)
  const [isMergeModalOpen, setIsMergeModalOpen] = React.useState(false);
  const [mergeSearchQuery, setMergeSearchQuery] = React.useState("");
  const [mergeCandidates, setMergeCandidates] = React.useState<LiveConversationItem[]>([]);
  const [selectedMergeSourceId, setSelectedMergeSourceId] = React.useState("");
  const [isMergingConversation, setIsMergingConversation] = React.useState(false);

  // Close Status / Priority / Tag / Schedule menus when clicking outside
  React.useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest("[data-detail-dropdown]")) {
        setOpenStatusMenu(false);
        setOpenPriorityMenu(false);
        setOpenTagMenu(false);
      }
      if (scheduleMenuRef.current && !scheduleMenuRef.current.contains(target)) {
        setIsScheduleMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  // Phase 2 & 6: Live Real-Time Presence & Traffic Cop collision avoidance
  const { viewers: liveViewers, reportTyping } = useConversationPresence(selectedId);

  // Phase 2: Attachment uploads via Storage Engine
  const [attachedFiles, setAttachedFiles] = React.useState<
    { id?: string; name: string; size: number; signedUrl?: string }[]
  >([]);
  const [isUploadingFile, setIsUploadingFile] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [previewModalState, setPreviewModalState] = React.useState<{
    isOpen: boolean;
    attachments: PreviewableAttachment[];
    initialIndex: number;
  }>({
    isOpen: false,
    attachments: [],
    initialIndex: 0,
  });

  // Reset to page 1 when filters/search change
  React.useEffect(() => {
    setCurrentPage(1);
  }, [activeMailbox, activeFolder, activeTag, activeViewId, searchQuery, pageSize]);

  // 1. Load Conversations List from live PostgreSQL API (SWR-cached for instant navigation)
  const loadConversations = React.useCallback((options?: { silent?: boolean; force?: boolean }) => {
    const params = new URLSearchParams();
    if (activeMailbox && activeMailbox !== "all") params.set("mailboxId", activeMailbox);
    if (activeFolder) params.set("folder", activeFolder);
    if (activeTag) params.set("tag", activeTag);
    if (activeViewId) params.set("viewId", activeViewId);
    if (searchQuery.trim()) params.set("q", searchQuery.trim());
    params.set("page", String(currentPage));
    params.set("limit", String(pageSize));

    const queryKey = `conv_list:${params.toString()}`;
    if (options?.force) {
      invalidateCached("conv_list:");
    }
    const cached = (!options?.silent && !options?.force) ? getCached<{
      conversations: LiveConversationItem[];
      total: number;
      totalPages: number;
    }>(queryKey, 15_000) : null;

    if (cached) {
      setConversationsList(cached.data.conversations);
      setTotalConversations(cached.data.total);
      setTotalPages(cached.data.totalPages);
      setIsLoadingList(false);
      if (cached.isFresh) return;
    } else if (!options?.silent && !options?.force) {
      setIsLoadingList(true);
    }

    fetch(`/api/conversations?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.conversations) {
          const total = Number(data.total ?? data.conversations.length);
          const totalPagesVal = Math.max(1, Number(data.totalPages ?? 1));
          setCached(queryKey, {
            conversations: data.conversations,
            total,
            totalPages: totalPagesVal,
          });
          setConversationsList(data.conversations);
          setTotalConversations(total);
          setTotalPages(totalPagesVal);
        }
      })
      .catch(() => { })
      .finally(() => {
        if (!options?.silent && !cached) {
          setIsLoadingList(false);
        }
      });
  }, [activeMailbox, activeFolder, activeTag, activeViewId, searchQuery, currentPage, pageSize]);

  const loadConversationsRef = React.useRef(loadConversations);
  loadConversationsRef.current = loadConversations;

  React.useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  // Automatic Background Gmail Sync Poller (throttled across navigations, every 90s)
  React.useEffect(() => {
    const triggerAutoSync = () => {
      const lastSync = Number(sessionStorage.getItem("hs_last_auto_sync") || 0);
      if (Date.now() - lastSync < 60_000) return;
      sessionStorage.setItem("hs_last_auto_sync", String(Date.now()));

      fetch("/api/mailboxes/auto-sync", { method: "POST" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && data.syncedCount > 0) {
            invalidateCached("conv_list:");
            loadConversationsRef.current({ silent: true });
            window.dispatchEvent(new CustomEvent("inbox:refresh-counts"));
          }
        })
        .catch(() => { });
    };

    const initialTimer = setTimeout(triggerAutoSync, 8000);
    const pollInterval = setInterval(triggerAutoSync, 90000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(pollInterval);
    };
  }, []);

  const applyDraftFromResponse = React.useCallback(
    (
      id: string,
      dbDraft: {
        bodyHtml?: string;
        draftType?: string;
        ccEmails?: string[];
        bccEmails?: string[];
        updatedAt?: string;
        createdAt?: string;
      } | null
    ) => {
      const localKey = `hs_local_draft_${id}`;
      let localDraft: {
        bodyHtml?: string;
        composerMode?: string;
        ccEmails?: string[];
        bccEmails?: string[];
        updatedAt?: number;
      } | null = null;
      try {
        const rawLocal = window.localStorage.getItem(localKey);
        if (rawLocal) localDraft = JSON.parse(rawLocal);
      } catch { }

      const dbTime = dbDraft
        ? new Date(dbDraft.updatedAt || dbDraft.createdAt || 0).getTime()
        : 0;
      const localTime = localDraft?.updatedAt || 0;

      if (localDraft?.bodyHtml && localTime > dbTime) {
        setReplyHtml(localDraft.bodyHtml);
        setReplyText(localDraft.bodyHtml.replace(/<[^>]*>/g, " ").trim());
        setCcEmails(localDraft.ccEmails || []);
        setBccEmails(localDraft.bccEmails || []);
        setComposerMode(localDraft.composerMode === "note" ? "note" : "reply");
        setDraftLastSaved(new Date(localTime));
        setIsDraftRestored(true);
      } else if (dbDraft && dbDraft.bodyHtml) {
        setReplyHtml(dbDraft.bodyHtml);
        setReplyText(dbDraft.bodyHtml.replace(/<[^>]*>/g, " ").trim());
        setCcEmails(dbDraft.ccEmails || []);
        setBccEmails(dbDraft.bccEmails || []);
        setComposerMode(dbDraft.draftType === "note" ? "note" : "reply");
        setDraftLastSaved(new Date(dbDraft.updatedAt || dbDraft.createdAt || Date.now()));
        setIsDraftRestored(true);
        if ((dbDraft as any).version) {
          setDraftVersion((dbDraft as any).version);
        }
      } else {
        setIsDraftRestored(false);
        setDraftLastSaved(null);
      }
    },
    []
  );

  // Hover prefetching for instant ticket opens
  const hoverPrefetchTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const prefetchConversation = React.useCallback((id: string) => {
    const existing = getCached(`conv:${id}`, 15_000);
    if (existing?.isFresh) return;
    if (hoverPrefetchTimerRef.current) clearTimeout(hoverPrefetchTimerRef.current);
    hoverPrefetchTimerRef.current = setTimeout(() => {
      fetch(`/api/conversations/${id}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.conversation) {
            setCached(`conv:${id}`, data);
          }
        })
        .catch(() => { });
    }, 90);
  }, []);

  // 2. Load Single Conversation Detail & Messages (instant from cache + consolidated payload)
  const loadConversationDetail = React.useCallback(
    (id: string, options?: { silent?: boolean; applyDraft?: boolean; force?: boolean }) => {
      const cacheKey = `conv:${id}`;
      if (options?.force) {
        invalidateCached(cacheKey);
      }
      const cached = (!options?.silent && !options?.force)
        ? getCached<{
          conversation: LiveConversationItem;
          messages: LiveMessageItem[];
          activeOtherDrafts?: any[];
          draft?: any;
          isFollowing?: boolean;
        }>(cacheKey, 15_000)
        : null;

      if (cached) {
        setSelectedConversation(cached.data.conversation);
        setSelectedMessages(cached.data.messages || []);
        setActiveOtherDrafts(cached.data.activeOtherDrafts || []);
        if (cached.data.isFollowing !== undefined) {
          setIsFollowing(Boolean(cached.data.isFollowing));
        }
        if (options?.applyDraft) {
          applyDraftFromResponse(id, cached.data.draft || null);
        }
        setIsLoadingDetail(false);
        if (cached.isFresh) return;
      } else if (!options?.silent && !options?.force) {
        setIsLoadingDetail(true);
      }

      fetch(`/api/conversations/${id}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.conversation) {
            setCached(cacheKey, data);
            setSelectedConversation(data.conversation);
            setSelectedMessages(data.messages || []);
            setActiveOtherDrafts(data.activeOtherDrafts || []);
            if (data.isFollowing !== undefined) {
              setIsFollowing(Boolean(data.isFollowing));
            }
            if (options?.applyDraft && !cached) {
              applyDraftFromResponse(id, data.draft || null);
            }
          }
        })
        .catch(() => { })
        .finally(() => {
          if (!options?.silent && !cached) {
            setIsLoadingDetail(false);
          }
        });
    },
    [applyDraftFromResponse]
  );

  React.useEffect(() => {
    if (selectedId) {
      setComposerMode(null);
      setReplyHtml("");
      setReplyText("");
      setCcEmails([]);
      setBccEmails([]);
      setAttachedFiles([]);
      setHasCollisionReply(false);
      setCollisionAgentName(null);
      setDraftVersion(1);
      setDraftConflict(null);
      setScheduledSendAt(null);
      setIsScheduleMenuOpen(false);
      loadConversationDetail(selectedId, { applyDraft: true });
    } else {
      setSelectedConversation(null);
      setSelectedMessages([]);
      setActiveOtherDrafts([]);
      setReplyHtml("");
      setReplyText("");
      setCcEmails([]);
      setBccEmails([]);
      setIsDraftRestored(false);
      setDraftLastSaved(null);
      setDraftVersion(1);
      setDraftConflict(null);
      setScheduledSendAt(null);
      setIsScheduleMenuOpen(false);
    }
  }, [selectedId, loadConversationDetail]);

  // Phase 6: Instant localStorage persistence + Debounced Autosave to PostgreSQL conversation_drafts
  const autosaveTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);
  React.useEffect(() => {
    if (!selectedId || !composerMode || !replyHtml.trim()) return;

    try {
      window.localStorage.setItem(
        `hs_local_draft_${selectedId}`,
        JSON.stringify({
          bodyHtml: replyHtml,
          composerMode,
          ccEmails,
          bccEmails,
          updatedAt: Date.now(),
        })
      );
    } catch { }

    if (autosaveTimeoutRef.current) {
      clearTimeout(autosaveTimeoutRef.current);
    }

    autosaveTimeoutRef.current = setTimeout(() => {
      fetch(`/api/conversations/${selectedId}/draft`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bodyHtml: replyHtml,
          draftType: composerMode,
          toEmails: selectedConversation?.customerEmail
            ? [selectedConversation.customerEmail]
            : [],
          ccEmails,
          bccEmails,
          expectedVersion: draftVersion,
        }),
      })
        .then(async (res) => {
          if (res.status === 409) {
            const data = await res.json();
            setDraftConflict(data);
          } else if (res.ok) {
            const data = await res.json();
            if (data?.draft?.version) {
              setDraftVersion(data.draft.version);
            }
            setDraftConflict(null);
            setDraftLastSaved(new Date());
            notifyCountsChanged();
          }
        })
        .catch(() => { });
    }, 1200);

    return () => {
      if (autosaveTimeoutRef.current) clearTimeout(autosaveTimeoutRef.current);
    };
  }, [
    selectedId,
    composerMode,
    replyHtml,
    ccEmails,
    bccEmails,
    selectedConversation,
    notifyCountsChanged,
  ]);

  // Reset selected ticket when folder or mailbox changes (unless deep-linked via conversationId)
  React.useEffect(() => {
    setSelectedId(urlConversationId || null);
    setSelectedIds([]);
  }, [activeFolder, activeMailbox, urlConversationId]);

  // 3. Real-Time SSE Stream subscription: silent, debounced refresh on list events only
  const sseListDebounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => {
    return () => {
      if (sseListDebounceRef.current) clearTimeout(sseListDebounceRef.current);
    };
  }, []);

  useRealtimeStream((event) => {
    // Ignore presence heartbeats, notifications, and intermediate sync progress ticks
    if (
      event?.eventType === "presence.updated" ||
      event?.eventType === "notification.created" ||
      (event?.eventType === "mailbox.sync_progress" &&
        (event?.data?.syncProgress as { phase?: string } | null)?.phase !== "idle")
    ) {
      return;
    }

    if (event?.conversationId) {
      invalidateCached(`conv:${event.conversationId}`);
    }
    invalidateCached("conv_list:");

    if (selectedId && (!event?.conversationId || event.conversationId === selectedId)) {
      // Traffic Cop: detect if another agent replies while we are on the ticket
      if (
        event?.eventType === "conversation.reply_sent" ||
        event?.eventType === "note.added"
      ) {
        setHasCollisionReply(true);
        setCollisionAgentName("A teammate");
      }
      loadConversationDetail(selectedId, { silent: true });
    }

    if (event?.eventType === "customer.replied") {
      const convId = String(
        event.conversationId || event.data?.conversationId || ""
      );
      const assignedUserId =
        (event.data?.assignedUserId as string | null | undefined) ?? null;
      if (
        convId &&
        convId !== selectedId &&
        (!assignedUserId || !currentUser?.id || assignedUserId === currentUser.id)
      ) {
        setReplyToast({
          conversationId: convId,
          conversationNumber: Number(event.data?.conversationNumber || 0) || undefined,
          customerName: event.data?.customerName
            ? String(event.data.customerName)
            : event.data?.customerEmail
              ? String(event.data.customerEmail)
              : "Customer",
          subject: event.data?.subject ? String(event.data.subject) : undefined,
          preview: event.data?.preview ? String(event.data.preview) : undefined,
          assignedUserId,
        });
      }
    }

    if (sseListDebounceRef.current) clearTimeout(sseListDebounceRef.current);
    sseListDebounceRef.current = setTimeout(() => {
      sseListDebounceRef.current = null;
      loadConversationsRef.current({ silent: true });
    }, 1200);
  });

  // 4. Undo countdown timer (auto-flushes outbound email when grace period expires)
  React.useEffect(() => {
    if (undoCountdown === null) return;
    if (undoCountdown <= 0) {
      const convIdToSend = selectedId;
      const msgIdToSend = pendingSendMsgId;
      setUndoCountdown(null);
      setPendingSendMsgId(null);

      if (convIdToSend && msgIdToSend) {
        fetch(`/api/conversations/${convIdToSend}/reply/scheduled/send-now`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messageId: msgIdToSend }),
        })
          .catch(() => {})
          .finally(() => {
            loadConversationDetail(convIdToSend, { force: true });
            loadConversations({ force: true });
            notifyCountsChanged();
          });
      }
      return;
    }
    const timer = setTimeout(() => {
      setUndoCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undoCountdown]);

  // Phase 6: Image Upload handler for Tiptap Clipboard / Drag & Drop
  const handleUploadImageForEditor = async (
    file: File
  ): Promise<string | null> => {
    try {
      const formData = new FormData();
      formData.append("file", file);
      if (selectedId) formData.append("conversationId", selectedId);

      const res = await fetch("/api/storage/upload", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (res.ok && data.attachment?.signedUrl) {
        setAttachedFiles((prev) => [
          ...prev,
          {
            id: data.attachment.id,
            name: data.attachment.fileName,
            size: data.attachment.sizeBytes,
            signedUrl: data.attachment.signedUrl,
          },
        ]);
        return data.attachment.signedUrl;
      }
    } catch { }
    return null;
  };

  // Attachment upload handler
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploadingFile(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      if (selectedId) formData.append("conversationId", selectedId);

      const res = await fetch("/api/storage/upload", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (res.ok && data.attachment) {
        setAttachedFiles((prev) => [
          ...prev,
          {
            id: data.attachment.id,
            name: data.attachment.fileName,
            size: data.attachment.sizeBytes,
            signedUrl: data.attachment.signedUrl,
          },
        ]);
      } else {
        alert(data.error || "Failed to upload file.");
      }
    } catch {
      alert("Network error while uploading attachment.");
    } finally {
      setIsUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  // 5. Send Reply or Add Internal Note
  const handleSendReply = async () => {
    if (!selectedId || !replyHtml.trim()) return;

    setIsSendingReply(true);
    if (composerMode === "reply") {
      try {
        const res = await fetch(`/api/conversations/${selectedId}/reply`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            bodyHtml: replyHtml,
            bodyText: replyText || replyHtml.replace(/<[^>]*>/g, " "),
            ccEmails,
            bccEmails,
            attachmentIds: attachedFiles.map((f) => f.id).filter(Boolean),
            statusApplied: statusOnSend,
            scheduledAt: scheduledSendAt,
          }),
        });

        const data = await res.json();
        if (res.ok) {
          // Delete server & local draft
          try {
            window.localStorage.removeItem(`hs_local_draft_${selectedId}`);
          } catch { }
          fetch(`/api/conversations/${selectedId}/draft`, {
            method: "DELETE",
          }).catch(() => { });

          if (data.isScheduled) {
            setUndoCountdown(null);
            setPendingSendMsgId(null);
          } else {
            setPendingSendMsgId(data.messageId);
            setUndoCountdown(data.undoWindowSeconds || 15);
          }
          setScheduledSendAt(null);
          setReplyHtml("");
          setReplyText("");
          setCcEmails([]);
          setBccEmails([]);
          setAttachedFiles([]);
          setComposerMode(null);
          setIsDraftRestored(false);
          setDraftLastSaved(null);
          setHasCollisionReply(false);
          loadConversationDetail(selectedId, { force: true });
          loadConversations({ force: true });
          notifyCountsChanged();
        } else {
          alert(data.error || "Failed to send reply.");
        }
      } catch {
        alert("Network error sending reply.");
      } finally {
        setIsSendingReply(false);
      }
    } else if (composerMode === "note") {
      try {
        const res = await fetch(`/api/conversations/${selectedId}/notes`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            bodyHtml: replyHtml,
            bodyText: replyText || replyHtml.replace(/<[^>]*>/g, " "),
          }),
        });

        const data = await res.json();
        if (res.ok) {
          // Delete server & local draft
          try {
            window.localStorage.removeItem(`hs_local_draft_${selectedId}`);
          } catch { }
          fetch(`/api/conversations/${selectedId}/draft`, {
            method: "DELETE",
          }).catch(() => { });

          setReplyHtml("");
          setReplyText("");
          setAttachedFiles([]);
          setComposerMode(null);
          setIsDraftRestored(false);
          setDraftLastSaved(null);
          loadConversationDetail(selectedId, { force: true });
          loadConversations({ force: true });
          notifyCountsChanged();
        } else {
          alert(data.error || "Failed to add internal note.");
        }
      } catch {
        alert("Network error adding internal note.");
      } finally {
        setIsSendingReply(false);
      }
    }
  };

  // 6. Undo Send Handler (cancels pg-boss job, restores draft body & recipients, reopens if closed)
  const handleUndoSend = async () => {
    if (!selectedId || !pendingSendMsgId) return;

    try {
      const res = await fetch(`/api/conversations/${selectedId}/reply/undo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId: pendingSendMsgId }),
      });

      const data = await res.json().catch(() => null);
      if (res.ok) {
        setUndoCountdown(null);
        setPendingSendMsgId(null);
        if (data?.draft) {
          setReplyHtml(data.draft.bodyHtml || "");
          setReplyText(
            data.draft.bodyText ||
            (data.draft.bodyHtml || "").replace(/<[^>]*>/g, " ").trim()
          );
          setCcEmails(data.draft.ccEmails || []);
          setBccEmails(data.draft.bccEmails || []);
          setIsDraftRestored(true);
        }
        setComposerMode("reply");
        loadConversationDetail(selectedId, { force: true });
        loadConversations({ force: true });
        notifyCountsChanged();
      } else {
        alert(
          data?.error || "Could not undo send — the grace period may have elapsed."
        );
      }
    } catch {
      alert("Network error while undoing send.");
    }
  };

  // 7. Update Conversation Status / Priority / Assignee / Tags / Star
  const handleUpdateConversation = async (
    id: string,
    updates: Record<string, unknown>
  ) => {
    try {
      const res = await fetch(`/api/conversations/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });

      if (res.ok) {
        loadConversations({ force: true });
        notifyCountsChanged();
        if (selectedId === id) {
          loadConversationDetail(id, { force: true });
        }
      }
    } catch { }
  };

  // Quick-create & attach tag in detail view
  const handleCreateAndAddTag = async (conversationId: string, rawName: string) => {
    const clean = rawName.trim();
    if (!clean) return;
    try {
      const res = await fetch("/api/tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: clean, color: "#2563eb" }),
      });
      const data = await res.json();
      if (res.ok && data?.tag?.id) {
        loadTags({ force: true });
        setNewTagInput("");
        setOpenTagMenu(false);
        await handleUpdateConversation(conversationId, { addTagId: data.tag.id });
      }
    } catch { }
  };

  // Phase 6: Toggle Follow / Unfollow
  const handleToggleFollow = async () => {
    if (!selectedId) return;
    try {
      const res = await fetch(`/api/conversations/${selectedId}/follow`, {
        method: "POST",
      });
      const data = await res.json();
      if (res.ok && data?.isFollowing !== undefined) {
        setIsFollowing(data.isFollowing);
      }
    } catch { }
  };

  // Phase 6: Load merge candidates and merge conversation
  const loadMergeCandidates = React.useCallback(
    async (query: string) => {
      if (!selectedId) return;
      try {
        const params = new URLSearchParams({ folder: "open", limit: "20" });
        if (query.trim()) params.set("q", query.trim());
        const res = await fetch(`/api/conversations?${params.toString()}`);
        const data = await res.json();
        if (res.ok && Array.isArray(data.conversations)) {
          setMergeCandidates(
            data.conversations.filter(
              (c: LiveConversationItem) => c.id !== selectedId
            )
          );
        }
      } catch { }
    },
    [selectedId]
  );

  const handleOpenMergeModal = () => {
    setMergeSearchQuery("");
    setSelectedMergeSourceId("");
    setIsMergeModalOpen(true);
    loadMergeCandidates("");
  };

  const handleConfirmMergeConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !selectedMergeSourceId) return;
    setIsMergingConversation(true);
    try {
      const res = await fetch(`/api/conversations/${selectedId}/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceConversationId: selectedMergeSourceId }),
      });
      const data = await res.json();
      if (res.ok) {
        setIsMergeModalOpen(false);
        setSelectedMergeSourceId("");
        loadConversationDetail(selectedId, { force: true });
        loadConversations({ force: true });
        notifyCountsChanged();
      } else {
        alert(data.error || "Failed to merge conversations.");
      }
    } catch {
      alert("Network error while merging conversations.");
    } finally {
      setIsMergingConversation(false);
    }
  };

  // Create New Outbound Conversation (Phase 4 & 6)
  const handleCreateNewConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !newConvMailboxId ||
      !newConvToEmail.trim() ||
      !newConvSubject.trim() ||
      !newConvBodyHtml.trim()
    ) {
      return;
    }

    setIsCreatingConv(true);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mailboxId: newConvMailboxId,
          toEmail: newConvToEmail.trim().toLowerCase(),
          ccEmails: newConvCcEmails,
          bccEmails: newConvBccEmails,
          customerName: newConvCustomerName.trim() || undefined,
          subject: newConvSubject.trim(),
          bodyHtml: newConvBodyHtml,
          bodyText:
            newConvBodyText || newConvBodyHtml.replace(/<[^>]*>/g, " ").trim(),
          statusApplied: newConvStatus,
        }),
      });

      const data = await res.json();
      if (res.ok && data?.conversationId) {
        setShowNewComposeModal(false);
        setNewConvToEmail("");
        setNewConvCcEmails([]);
        setNewConvBccEmails([]);
        setShowNewConvCc(false);
        setShowNewConvBcc(false);
        setNewConvCustomerName("");
        setNewConvSubject("");
        setNewConvBodyHtml("");
        setNewConvBodyText("");
        if (isComposeNewParam) {
          router.replace(
            `/inbox?folder=${newConvStatus === "closed" ? "closed" : "sent"}&conversationId=${encodeURIComponent(data.conversationId)}`,
            { scroll: false }
          );
          setSelectedId(data.conversationId);
        } else {
          selectConversation(data.conversationId);
        }
        if (data.messageId) {
          setPendingSendMsgId(data.messageId);
          setUndoCountdown(data.undoWindowSeconds || 15);
        }
        loadConversations({ force: true });
        notifyCountsChanged();
      } else {
        alert(data?.error || "Failed to create conversation.");
      }
    } catch {
      alert("Network error creating conversation.");
    } finally {
      setIsCreatingConv(false);
    }
  };

  // 8. Bulk Operations
  const handleBulkAction = async (action: string, value?: string) => {
    if (selectedIds.length === 0) return;

    try {
      const res = await fetch("/api/conversations/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationIds: selectedIds, action, value }),
      });

      if (res.ok) {
        setSelectedIds([]);
        setOpenBulkAssignMenu(false);
        loadConversations({ force: true });
        notifyCountsChanged();
      }
    } catch { }
  };

  const handleToggleSelectAll = () => {
    if (selectedIds.length === conversationsList.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(conversationsList.map((c) => c.id));
    }
  };

  const handleToggleSelectOne = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  // 9. Keyboard shortcuts (Help Scout / FreeScout standard: j/k, o/Enter, x, e, s, r, n, Escape)
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable
      ) {
        if (e.key === "Escape") {
          target.blur();
        }
        return;
      }

      if (e.key === "/") {
        e.preventDefault();
        router.push("/search");
      } else if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setFocusedIndex((prev) =>
          Math.min(prev + 1, Math.max(0, conversationsList.length - 1))
        );
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setFocusedIndex((prev) => Math.max(prev - 1, 0));
      } else if (e.key === "Enter" || e.key === "o") {
        if (!selectedId && conversationsList[focusedIndex]) {
          e.preventDefault();
          selectConversation(conversationsList[focusedIndex].id);
        }
      } else if (e.key === "x") {
        if (!selectedId && conversationsList[focusedIndex]) {
          e.preventDefault();
          const targetId = conversationsList[focusedIndex].id;
          setSelectedIds((prev) =>
            prev.includes(targetId)
              ? prev.filter((id) => id !== targetId)
              : [...prev, targetId]
          );
        }
      } else if (e.key === "e") {
        // Archive / Close
        e.preventDefault();
        if (selectedId) {
          handleUpdateConversation(selectedId, { status: "closed" });
        } else if (selectedIds.length > 0) {
          handleBulkAction("status", "closed");
        } else if (conversationsList[focusedIndex]) {
          handleUpdateConversation(conversationsList[focusedIndex].id, {
            status: "closed",
          });
        }
      } else if (e.key === "s") {
        // Star toggle
        e.preventDefault();
        if (selectedId && selectedConversation) {
          handleUpdateConversation(selectedId, {
            isStarred: !selectedConversation.isStarred,
          });
        } else if (conversationsList[focusedIndex]) {
          const item = conversationsList[focusedIndex];
          handleUpdateConversation(item.id, { isStarred: !item.isStarred });
        }
      } else if (e.key === "r") {
        // Reply
        if (selectedId) {
          e.preventDefault();
          setComposerMode("reply");
        }
      } else if (e.key === "n") {
        // Note
        if (selectedId) {
          e.preventDefault();
          setComposerMode("note");
        }
      } else if (e.key === "a") {
        // Assign
        if (selectedId) {
          e.preventDefault();
          setOpenAssigneeMenu((prev) => !prev);
        }
      } else if (e.key === "Escape") {
        if (showNewComposeModal) {
          setShowNewComposeModal(false);
        } else if (openAssigneeMenu || openStatusMenu || openPriorityMenu || openTagMenu) {
          setOpenAssigneeMenu(false);
          setOpenStatusMenu(false);
          setOpenPriorityMenu(false);
          setOpenTagMenu(false);
        } else if (composerMode) {
          setComposerMode(null);
        } else if (selectedId) {
          selectConversation(null);
        } else if (selectedIds.length > 0) {
          setSelectedIds([]);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    selectedId,
    selectedConversation,
    conversationsList,
    focusedIndex,
    selectedIds,
    composerMode,
    showNewComposeModal,
    openAssigneeMenu,
    openStatusMenu,
    openPriorityMenu,
    openTagMenu,
    selectConversation,
  ]);

  const closeNewComposeModal = () => {
    setShowNewComposeModal(false);
    if (isComposeNewParam) {
      router.replace(
        `/inbox?folder=${activeFolder}${activeMailbox !== "all" ? `&mailbox=${activeMailbox}` : ""
        }`
      );
    }
  };

  const newComposeModalNode = showNewComposeModal ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-blue-600" />
            <h2 className="text-sm font-bold text-slate-900">
              New Outbound Conversation
            </h2>
          </div>
          <button
            type="button"
            onClick={closeNewComposeModal}
            className="text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleCreateNewConversation} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                From Connected Mailbox *
              </label>
              <select
                required
                value={newConvMailboxId}
                onChange={(e) => setNewConvMailboxId(e.target.value)}
                className="h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
              >
                <option value="">Select mailbox...</option>
                {availableMailboxes.map((mb) => (
                  <option key={mb.id} value={mb.id}>
                    {mb.name} ({mb.email})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="block text-[11px] font-semibold text-slate-600">
                  To Customer Email *
                </label>
                <div className="flex items-center gap-2 text-[11px] text-blue-600">
                  {!showNewConvCc && (
                    <button
                      type="button"
                      onClick={() => setShowNewConvCc(true)}
                      className="hover:underline cursor-pointer"
                    >
                      + CC
                    </button>
                  )}
                  {!showNewConvBcc && (
                    <button
                      type="button"
                      onClick={() => setShowNewConvBcc(true)}
                      className="hover:underline cursor-pointer"
                    >
                      + BCC
                    </button>
                  )}
                </div>
              </div>
              <RecipientEmailInput
                multiple={false}
                value={newConvToEmail ? [newConvToEmail] : []}
                onChange={(emails) => setNewConvToEmail(emails[0] || "")}
                onSelectContact={(contact) => {
                  if (contact.name && !newConvCustomerName.trim()) {
                    setNewConvCustomerName(contact.name);
                  }
                }}
                placeholder="Search customer or enter email..."
              />
            </div>
          </div>

          {(showNewConvCc || showNewConvBcc) && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {showNewConvCc && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    CC
                  </label>
                  <RecipientEmailInput
                    value={newConvCcEmails}
                    onChange={setNewConvCcEmails}
                    placeholder="Search customer or enter CC email..."
                  />
                </div>
              )}
              {showNewConvBcc && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    BCC
                  </label>
                  <RecipientEmailInput
                    value={newConvBccEmails}
                    onChange={setNewConvBccEmails}
                    placeholder="Search customer or enter BCC email..."
                  />
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Customer Name (Optional)
              </label>
              <input
                type="text"
                value={newConvCustomerName}
                onChange={(e) => setNewConvCustomerName(e.target.value)}
                placeholder="Jane Doe"
                className="h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Subject *
              </label>
              <input
                type="text"
                required
                value={newConvSubject}
                onChange={(e) => setNewConvSubject(e.target.value)}
                placeholder="Subject line..."
                className="h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Message *
            </label>
            <TiptapEditor
              contentHtml={newConvBodyHtml}
              onChange={(html, text) => {
                setNewConvBodyHtml(html);
                setNewConvBodyText(text);
              }}
              mode="reply"
              placeholder="Write your outbound email message..."
              onUploadImage={handleUploadImageForEditor}
              minHeight="140px"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <select
              value={newConvStatus}
              onChange={(e) =>
                setNewConvStatus(e.target.value as "open" | "pending" | "closed")
              }
              className="h-8 rounded border border-slate-200 bg-white px-2 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="open">Send &amp; Keep Active</option>
              <option value="pending">Send &amp; Set Pending</option>
              <option value="closed">Send &amp; Close</option>
            </select>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={closeNewComposeModal}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={
                  isCreatingConv ||
                  !newConvMailboxId ||
                  !newConvToEmail.trim() ||
                  !newConvSubject.trim() ||
                  !newConvBodyHtml.trim()
                }
              >
                <Send className="h-3.5 w-3.5 mr-1" />
                {isCreatingConv ? "Sending..." : "Send Email (15s Undo)"}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  ) : null;

  // ============================================================================
  // MODE 1: FULL-WIDTH CONVERSATION TABLE LIST (Matches User's Screenshot Exactly)
  // ============================================================================
  if (!selectedId || !selectedConversation) {
    return (
      <div className="flex h-full w-full flex-col overflow-hidden bg-white select-none">
        {/* Top Folder Header Bar */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-3">
            <h1 className="text-base font-bold capitalize text-slate-800">
              {activeFolder.replace("-", " ")}
            </h1>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
              {totalConversations} conversations
            </span>
          </div>
        </div>

        {/* Floating Bulk Action Bar (when rows are selected) */}
        {selectedIds.length > 0 && (
          <div className="flex items-center justify-between bg-blue-600 px-5 py-2 text-xs font-semibold text-white shadow-md transition-all">
            <div className="flex items-center gap-2">
              <Check className="h-4 w-4" />
              <span>{selectedIds.length} conversation(s) selected</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Button
                  variant="outline"
                  size="sm"
                  className="bg-white/10 hover:bg-white/20 text-white border-white/20 h-7 text-xs"
                  onClick={() => setOpenBulkAssignMenu((prev) => !prev)}
                >
                  <UserPlus className="h-3.5 w-3.5 mr-1" />
                  Assign
                </Button>
                {openBulkAssignMenu && (
                  <AssigneePicker
                    agents={assignableAgents}
                    currentUserId={currentUser?.id}
                    selectedUserId={null}
                    onSelect={(uid) => handleBulkAction("assign", uid || "")}
                    onClose={() => setOpenBulkAssignMenu(false)}
                  />
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="bg-white/10 hover:bg-white/20 text-white border-white/20 h-7 text-xs"
                onClick={() => handleBulkAction("status", "closed")}
              >
                <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                Close
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="bg-white/10 hover:bg-white/20 text-white border-white/20 h-7 text-xs"
                onClick={() => handleBulkAction("status", "open")}
              >
                <Flag className="h-3.5 w-3.5 mr-1" />
                Open
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="bg-white/10 hover:bg-white/20 text-white border-white/20 h-7 text-xs"
                onClick={() => handleBulkAction("star")}
              >
                <Star className="h-3.5 w-3.5 mr-1 fill-white" />
                Star
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="bg-white/10 hover:bg-white/20 text-white border-white/20 h-7 text-xs"
                onClick={() => handleBulkAction("delete")}
              >
                <Trash2 className="h-3.5 w-3.5 mr-1" />
                Trash
              </Button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="rounded p-1 text-white/70 hover:text-white ml-2 cursor-pointer"
                title="Deselect all"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Help Scout / FreeScout Table Header: [ ] | Customer | Conversation | Number | Waiting */}
        <div className="grid grid-cols-[36px_210px_1fr_90px_120px] items-center border-b border-slate-200 bg-[#f9fafb] px-4 py-2 text-[11px] font-semibold text-slate-500 select-none">
          <div className="flex items-center justify-center">
            <input
              type="checkbox"
              checked={
                conversationsList.length > 0 &&
                selectedIds.length === conversationsList.length
              }
              onChange={handleToggleSelectAll}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 cursor-pointer"
              title="Select all conversations"
            />
          </div>
          <div>Customer</div>
          <div>Conversation</div>
          <div className="text-right pr-3">Number</div>
          <div className="text-right pr-2">
            {activeFolder === "sent" ? "Sent ↓" : "Waiting ↓"}
          </div>
        </div>

        {/* Scrollable Conversation Rows (Matches Screenshot Exactly) */}
        <div className="flex-1 divide-y divide-slate-200/70 overflow-y-auto">
          {isLoadingList ? (
            <div className="p-12 text-center text-xs text-slate-400">
              Loading conversations from PostgreSQL...
            </div>
          ) : conversationsList.length === 0 ? (
            <div className="p-16 text-center space-y-3">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                <Inbox className="h-6 w-6" />
              </div>
              <div className="text-sm font-semibold text-slate-700">
                No conversations in this folder
              </div>
              <p className="text-xs text-slate-400 max-w-sm mx-auto">
                Inbound emails from your connected Google Workspace mailboxes or test simulations will appear here automatically.
              </p>
            </div>
          ) : (
            conversationsList.map((conv, idx) => {
              const isSelected = selectedIds.includes(conv.id);
              const isFocused = idx === focusedIndex;
              const waitingText = formatWaitingTime(
                conv.customerWaitingSince || conv.lastReplyAt || conv.createdAt
              );

              return (
                <div
                  key={conv.id}
                  onMouseEnter={() => prefetchConversation(conv.id)}
                  onClick={() => selectConversation(conv.id)}
                  className={cn(
                    "group relative grid grid-cols-[36px_210px_1fr_90px_120px] items-center px-4 py-3 transition-colors cursor-pointer",
                    !conv.isReadByAgent
                      ? "bg-white hover:bg-[#f0f6ff]"
                      : "bg-[#fcfcfd] hover:bg-[#f0f6ff]",
                    isSelected && "bg-blue-50/70 hover:bg-blue-50",
                    isFocused && !isSelected && "bg-blue-50/30 ring-1 ring-blue-300"
                  )}
                >
                  {/* Unread blue indicator bar on left border */}
                  {!conv.isReadByAgent && (
                    <span className="absolute inset-y-0 left-0 w-1 bg-blue-600" />
                  )}

                  {/* Column 1: Checkbox */}
                  <div
                    className="flex items-center justify-center"
                    onClick={(e) => handleToggleSelectOne(conv.id, e)}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => { }}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 cursor-pointer"
                    />
                  </div>

                  {/* Column 2: Customer Name & Email */}
                  <div className="pr-3 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          "truncate text-xs",
                          !conv.isReadByAgent
                            ? "font-bold text-slate-900"
                            : "font-semibold text-slate-700"
                        )}
                      >
                        {conv.customerName}
                      </span>
                      {conv.threadsCount > 1 && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.2 text-[10px] font-semibold text-slate-500">
                          {conv.threadsCount}
                        </span>
                      )}
                    </div>
                    <div className="truncate text-[11px] text-slate-400">
                      {conv.customerEmail}
                    </div>
                  </div>

                  {/* Column 3: Subject, Tags, Mailbox Pill & Preview */}
                  <div className="min-w-0 pr-4 space-y-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Star
                        onClick={(e) => {
                          e.stopPropagation();
                          handleUpdateConversation(conv.id, {
                            isStarred: !conv.isStarred,
                          });
                        }}
                        className={cn(
                          "h-3.5 w-3.5 shrink-0 cursor-pointer",
                          conv.isStarred
                            ? "fill-amber-400 text-amber-400"
                            : "text-slate-300 group-hover:text-slate-400"
                        )}
                      />
                      {conv.mailboxEmail && (
                        <span className="shrink-0 rounded bg-slate-200/80 px-1.5 py-0.2 text-[10px] font-medium text-slate-700">
                          {conv.mailboxEmail}
                        </span>
                      )}
                      {conv.tags.map((t) => (
                        <span
                          key={t.name}
                          className="shrink-0 rounded px-1.5 py-0.2 text-[10px] font-medium text-white"
                          style={{ backgroundColor: t.color || "#64748b" }}
                        >
                          {t.name}
                        </span>
                      ))}
                      <span
                        className={cn(
                          "truncate text-xs",
                          !conv.isReadByAgent
                            ? "font-bold text-slate-900"
                            : "font-semibold text-slate-800"
                        )}
                      >
                        {conv.subject}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 pl-5 min-w-0">
                      {conv.hasAttachments && (
                        <Paperclip className="h-3 w-3 shrink-0 text-slate-400" />
                      )}
                      <p className="truncate text-xs text-slate-500">
                        {conv.preview || "No preview available."}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 pl-5 pt-0.5">
                      <PriorityBadge priority={conv.priority as ConversationPriority} />
                      <ConversationStatusBadge status={conv.status as ConversationStatus} />
                      {conv.sla && (
                        <SlaBadge
                          status={conv.sla.calculatedStatus || conv.sla.status}
                          remainingMinutes={conv.sla.remainingMinutes}
                          dueAt={conv.sla.dueAt}
                          targetType={conv.sla.activeTarget}
                          size="xs"
                        />
                      )}
                    </div>
                  </div>

                  {/* Column 4: Number */}
                  <div className="text-right pr-3 font-mono text-xs text-slate-500">
                    #{conv.number}
                  </div>

                  {/* Column 5: Waiting Time & Hover Actions */}
                  <div className="text-right pr-2">
                    <span className="text-xs text-slate-500 group-hover:hidden">
                      {waitingText}
                    </span>
                    <div className="hidden group-hover:inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          selectConversation(conv.id);
                          setComposerMode("reply");
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-blue-600 cursor-pointer"
                        title="Quick Reply"
                      >
                        <Reply className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleUpdateConversation(conv.id, {
                            status: conv.status === "closed" ? "open" : "closed",
                          });
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-emerald-600 cursor-pointer"
                        title={conv.status === "closed" ? "Reopen" : "Close Ticket"}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pagination Footer Bar */}
        {totalConversations > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/80 px-5 py-2.5 text-xs text-slate-600 shrink-0">
            <div className="flex items-center gap-3">
              <span>
                Showing{" "}
                <strong className="text-slate-900">
                  {(currentPage - 1) * pageSize + 1}–
                  {Math.min(currentPage * pageSize, totalConversations)}
                </strong>{" "}
                of <strong className="text-slate-900">{totalConversations}</strong> conversations
              </span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="h-7 rounded border border-slate-200 bg-white px-2 text-xs text-slate-700 focus:border-blue-500 focus:outline-none cursor-pointer"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-slate-500 mr-1">
                Page <strong className="text-slate-800">{currentPage}</strong> of{" "}
                <strong className="text-slate-800">{totalPages}</strong>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={currentPage <= 1 || isLoadingList}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5 mr-1" />
                Previous
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={currentPage >= totalPages || isLoadingList}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
                <ChevronRight className="h-3.5 w-3.5 ml-1" />
              </Button>
            </div>
          </div>
        )}

        {newComposeModalNode}
      </div>
    );
  }

  // ============================================================================
  // MODE 2: CONVERSATION DETAIL VIEW (Thread Timeline & Working Composer)
  // ============================================================================
  const lastMessage =
    selectedMessages.length > 0
      ? selectedMessages[selectedMessages.length - 1]
      : null;

  return (
    <div className="flex h-full w-full overflow-hidden bg-white select-text">
      {/* Main Conversation Thread & Reply Area */}
      <section className="flex flex-1 flex-col overflow-hidden bg-[#f8fafc]">
        {/* Top Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2">
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                selectConversation(null);
                loadConversations();
              }}
              className="gap-1 font-semibold text-slate-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to List
            </Button>

            <div className="mx-1 h-4 w-px bg-slate-200" />

            <Button
              variant={composerMode === "reply" ? "default" : "outline"}
              size="sm"
              onClick={() =>
                setComposerMode(composerMode === "reply" ? null : "reply")
              }
            >
              <Reply className="h-3.5 w-3.5" />
              Reply
            </Button>

            <Button
              variant={composerMode === "note" ? "amber" : "outline"}
              size="sm"
              onClick={() =>
                setComposerMode(composerMode === "note" ? null : "note")
              }
              className={
                composerMode !== "note"
                  ? "border-amber-200 bg-amber-50/60 text-amber-900 hover:bg-amber-100/70"
                  : ""
              }
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              Add Note
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                handleUpdateConversation(selectedConversation.id, {
                  status:
                    selectedConversation.status === "closed"
                      ? "open"
                      : "closed",
                })
              }
            >
              <CheckCircle2 className="h-3.5 w-3.5 mr-1 text-emerald-600" />
              {selectedConversation.status === "closed"
                ? "Reopen Ticket"
                : "Close Ticket"}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={handleOpenMergeModal}
              title="Merge another conversation into this ticket"
            >
              <GitMerge className="h-3.5 w-3.5 mr-1 text-slate-600" />
              Merge
            </Button>

            <Button
              variant="ghost"
              size="icon"
              title="Move to Trash"
              onClick={() => {
                if (confirm("Move this conversation to Trash?")) {
                  fetch(`/api/conversations/${selectedConversation.id}`, {
                    method: "DELETE",
                  }).then(() => {
                    invalidateCached(`conv:${selectedConversation.id}`);
                    selectConversation(null);
                    loadConversations({ force: true });
                    notifyCountsChanged();
                  });
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5 text-slate-500" />
            </Button>
          </div>

          {/* Right Toolbar: Assignee + Priority + Status */}
          <div className="flex items-center gap-2">
            {/* Interactive Assignee Picker */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setOpenAssigneeMenu((prev) => !prev);
                  setOpenStatusMenu(false);
                  setOpenPriorityMenu(false);
                }}
                className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs hover:bg-slate-100 transition-colors cursor-pointer"
                title="Assign ticket (Shortcut: a)"
              >
                <UserCheck className="h-3.5 w-3.5 text-slate-500" />
                <span className="text-slate-500">Assignee:</span>
                <span className="font-semibold text-slate-900">
                  {selectedConversation.assignedUserName ?? "Unassigned"}
                </span>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>

              {openAssigneeMenu && (
                <AssigneePicker
                  agents={assignableAgents}
                  currentUserId={currentUser?.id}
                  selectedUserId={selectedConversation.assignedUserId}
                  onSelect={(userId) =>
                    handleUpdateConversation(selectedConversation.id, {
                      assignedUserId: userId,
                    })
                  }
                  onClose={() => setOpenAssigneeMenu(false)}
                />
              )}
            </div>

            {/* Interactive Priority Dropdown */}
            <div className="relative" data-detail-dropdown>
              <button
                type="button"
                onClick={() => {
                  setOpenPriorityMenu((prev) => !prev);
                  setOpenStatusMenu(false);
                  setOpenAssigneeMenu(false);
                }}
                className="flex items-center gap-1 cursor-pointer"
                title="Change priority"
              >
                <PriorityBadge
                  priority={
                    selectedConversation.priority as ConversationPriority
                  }
                />
              </button>
              {openPriorityMenu && (
                <div className="absolute right-0 mt-1 w-32 rounded-lg border border-slate-200 bg-white p-1 text-xs shadow-xl z-30">
                  {(["low", "normal", "high", "urgent"] as const).map((pr) => (
                    <button
                      key={pr}
                      type="button"
                      onClick={() => {
                        handleUpdateConversation(selectedConversation.id, {
                          priority: pr,
                        });
                        setOpenPriorityMenu(false);
                      }}
                      className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left capitalize hover:bg-slate-100 cursor-pointer"
                    >
                      <span>{pr}</span>
                      {selectedConversation.priority === pr && (
                        <Check className="h-3 w-3 text-blue-600" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Status Dropdown */}
            <div className="relative" data-detail-dropdown>
              <button
                type="button"
                onClick={() => {
                  setOpenStatusMenu(!openStatusMenu);
                  setOpenAssigneeMenu(false);
                  setOpenPriorityMenu(false);
                }}
                className="cursor-pointer"
                title="Current ticket status"
              >
                <ConversationStatusBadge status={selectedConversation.status as ConversationStatus} />
              </button>
              {openStatusMenu && (
                <div className="absolute right-0 mt-1 w-36 rounded-lg border border-slate-200 bg-white p-1 text-xs shadow-xl z-30">
                  {[
                    { value: "open", label: "Active (Open)" },
                    { value: "pending", label: "Pending" },
                    { value: "closed", label: "Closed" },
                    { value: "spam", label: "Spam" },
                  ].map((st) => (
                    <button
                      key={st.value}
                      type="button"
                      onClick={() => {
                        handleUpdateConversation(selectedConversation.id, {
                          status: st.value,
                        });
                        setOpenStatusMenu(false);
                      }}
                      className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left hover:bg-slate-100 cursor-pointer"
                    >
                      <span>{st.label}</span>
                      {selectedConversation.status === st.value && (
                        <Check className="h-3 w-3 text-blue-600" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Live SLA Badge in Detail Header */}
            {selectedConversation.sla && (
              <SlaBadge
                status={selectedConversation.sla.calculatedStatus || selectedConversation.sla.status}
                remainingMinutes={selectedConversation.sla.remainingMinutes}
                dueAt={selectedConversation.sla.dueAt}
                targetType={selectedConversation.sla.activeTarget}
                size="md"
              />
            )}
          </div>
        </div>

        {/* 15-Second Undo Send Floating Alert */}
        {undoCountdown !== null && (
          <div className="flex items-center justify-between bg-slate-900 px-5 py-2 text-xs text-white">
            <div className="flex items-center gap-2">
              <Clock className="h-3.5 w-3.5 text-amber-400 animate-spin" />
              <span>
                Reply queued in <strong>pg-boss</strong> — sending via Gmail API in{" "}
                <strong>{undoCountdown}s</strong>...
              </span>
            </div>
            <Button variant="amber" size="sm" onClick={handleUndoSend}>
              <Undo2 className="h-3.5 w-3.5" />
              Undo Send
            </Button>
          </div>
        )}

        {/* Subject Header Block */}
        <div className="border-b border-slate-200 bg-white px-6 py-3.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  title={selectedConversation.isStarred ? "Unstar conversation" : "Star conversation"}
                  onClick={() =>
                    handleUpdateConversation(selectedConversation.id, {
                      isStarred: !selectedConversation.isStarred,
                    })
                  }
                  className="cursor-pointer inline-flex items-center"
                >
                  <Star
                    className={cn(
                      "h-4 w-4",
                      selectedConversation.isStarred
                        ? "fill-amber-400 text-amber-400"
                        : "text-slate-300"
                    )}
                  />
                </span>
                <button
                  type="button"
                  onClick={handleToggleFollow}
                  className={cn(
                    "flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium transition-colors cursor-pointer",
                    isFollowing
                      ? "bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  )}
                  title={isFollowing ? "Unfollow ticket notifications" : "Follow ticket notifications"}
                >
                  <Eye className="h-3 w-3" />
                  <span>{isFollowing ? "Following" : "Follow"}</span>
                </button>
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-700">
                  #{selectedConversation.number}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const ticketPath = `/conversations/${
                      selectedConversation.number || selectedConversation.id
                    }`;
                    const fullUrl =
                      typeof window !== "undefined"
                        ? `${window.location.origin}${ticketPath}`
                        : ticketPath;
                    navigator.clipboard?.writeText(fullUrl).then(() => {
                      setCopiedTicketLink(true);
                      setTimeout(() => setCopiedTicketLink(false), 2000);
                    }).catch(() => {});
                  }}
                  title={`Copy direct link to ticket #${selectedConversation.number}`}
                  className={cn(
                    "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                    copiedTicketLink
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  )}
                >
                  {copiedTicketLink ? (
                    <>
                      <Check className="h-3 w-3" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="h-3 w-3" />
                      <span>Copy link</span>
                    </>
                  )}
                </button>
                <h1 className="text-base font-bold text-slate-900">
                  {selectedConversation.subject}
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2 pl-6 text-xs text-slate-500">
                <span>
                  Mailbox: <strong>{selectedConversation.mailboxEmail}</strong>
                </span>
                <span>·</span>
                <span>
                  Customer: <strong>{selectedConversation.customerName}</strong>{" "}
                  &lt;{selectedConversation.customerEmail}&gt;
                </span>
                {selectedConversation.tags.map((t) => (
                  <span
                    key={t.id || t.name}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-white"
                    style={{ backgroundColor: t.color || "#64748b" }}
                  >
                    <span>#{t.name}</span>
                    {t.id && (
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateConversation(selectedConversation.id, {
                            removeTagId: t.id,
                          })
                        }
                        className="hover:opacity-75 cursor-pointer"
                        title={`Remove tag ${t.name}`}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}

                {/* Interactive Add Tag Popover */}
                <div className="relative" data-detail-dropdown>
                  <button
                    type="button"
                    onClick={() => setOpenTagMenu((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded border border-dashed border-slate-300 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:border-blue-400 hover:text-blue-600 cursor-pointer"
                  >
                    <Tag className="h-2.5 w-2.5" />
                    <span>+ Tag</span>
                  </button>

                  {openTagMenu && (
                    <div className="absolute left-0 mt-1 w-52 rounded-lg border border-slate-200 bg-white p-1.5 text-xs shadow-xl z-30">
                      <input
                        type="text"
                        autoFocus
                        value={newTagInput}
                        onChange={(e) => setNewTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && newTagInput.trim()) {
                            e.preventDefault();
                            handleCreateAndAddTag(
                              selectedConversation.id,
                              newTagInput
                            );
                          }
                        }}
                        placeholder="Filter or press Enter to create..."
                        className="mb-1 h-7 w-full rounded border border-slate-200 bg-slate-50 px-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                      />
                      <div className="max-h-40 overflow-y-auto space-y-0.5">
                        {availableTags
                          .filter((at) =>
                            at.name
                              .toLowerCase()
                              .includes(newTagInput.trim().toLowerCase())
                          )
                          .map((at) => {
                            const alreadyAttached =
                              selectedConversation.tags.some(
                                (ct) => ct.id === at.id || ct.name === at.name
                              );
                            return (
                              <button
                                key={at.id}
                                type="button"
                                onClick={() => {
                                  handleUpdateConversation(
                                    selectedConversation.id,
                                    alreadyAttached
                                      ? { removeTagId: at.id }
                                      : { addTagId: at.id }
                                  );
                                  setOpenTagMenu(false);
                                }}
                                className="flex w-full items-center justify-between rounded px-2 py-1 text-left hover:bg-slate-100 cursor-pointer"
                              >
                                <span className="flex items-center gap-1.5 truncate">
                                  <span
                                    className="h-2 w-2 shrink-0 rounded-full"
                                    style={{
                                      backgroundColor: at.color || "#64748b",
                                    }}
                                  />
                                  <span className="truncate text-slate-700">
                                    {at.name}
                                  </span>
                                </span>
                                {alreadyAttached && (
                                  <Check className="h-3 w-3 text-blue-600" />
                                )}
                              </button>
                            );
                          })}
                        {newTagInput.trim() &&
                          !availableTags.some(
                            (at) =>
                              at.name.toLowerCase() ===
                              newTagInput.trim().toLowerCase()
                          ) && (
                            <button
                              type="button"
                              onClick={() =>
                                handleCreateAndAddTag(
                                  selectedConversation.id,
                                  newTagInput
                                )
                              }
                              className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left font-semibold text-blue-600 hover:bg-blue-50 cursor-pointer"
                            >
                              <Plus className="h-3 w-3" />
                              <span className="truncate">
                                Create &quot;{newTagInput.trim()}&quot;
                              </span>
                            </button>
                          )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Traffic Cop Real-Time Collision Banner */}
            {liveViewers.length > 0 && (
              <div className="flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs text-amber-900 shadow-2xs">
                <Eye className="h-3.5 w-3.5 text-amber-600 animate-pulse" />
                <span>
                  <strong>{liveViewers[0].name}</strong> is{" "}
                  {liveViewers[0].status === "typing_reply" ||
                    liveViewers[0].status === "typing_note"
                    ? "currently typing a reply"
                    : "viewing this ticket"}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Scrollable Chronological Thread Chain + Composer */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {/* Reply / Note Composer (Phase 6: Tiptap Rich Editor, Saved Replies, CC/BCC, Drafts) */}
          {composerMode && (
            <div
              ref={composerRef}
              className={cn(
                "rounded-xl border p-4 shadow-md transition-all space-y-3",
                composerMode === "note"
                  ? "border-amber-300 bg-amber-50/60"
                  : "border-blue-300 bg-white"
              )}
            >
              {/* Traffic Cop Alert Banner */}
              <TrafficCopBanner
                viewers={liveViewers.map((v) => ({
                  userId: v.userId,
                  name: v.name,
                  isTyping:
                    v.status === "typing_reply" || v.status === "typing_note",
                }))}
                hasCollisionReply={hasCollisionReply}
                collisionAgentName={collisionAgentName || undefined}
                onRefreshThread={() => {
                  setHasCollisionReply(false);
                  loadConversationDetail(selectedConversation.id, { force: true });
                }}
                lastMessageIsInternalNote={lastMessage?.type === "internal_note"}
                mode={composerMode}
              />

              {/* Multi-Agent Active Draft Warning Banner (Feature 5) */}
              {activeOtherDrafts.length > 0 && (
                <div className="flex items-center justify-between rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 shadow-xs animate-in fade-in">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-200 text-[10px] font-bold text-amber-900">
                      {activeOtherDrafts[0].userName?.slice(0, 1) || "A"}
                    </span>
                    <span>
                      <strong>{activeOtherDrafts[0].userName || "Another teammate"}</strong> has an in-progress{" "}
                      {activeOtherDrafts[0].draftType === "note" ? "internal note draft" : "reply draft"} on this conversation (v{activeOtherDrafts[0].version}, updated {formatWaitingTime(activeOtherDrafts[0].updatedAt)}).
                    </span>
                  </div>
                </div>
              )}

              {/* Draft Concurrency Conflict Alert (Feature 5) */}
              {draftConflict && (
                <div className="flex items-center justify-between rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900 shadow-xs animate-in fade-in">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
                    <span>
                      A newer draft (v{draftConflict.serverVersion}) was saved from another window or session.
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        fetch(`/api/conversations/${selectedId}/draft`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            bodyHtml: replyHtml,
                            draftType: composerMode,
                            toEmails: selectedConversation?.customerEmail
                              ? [selectedConversation.customerEmail]
                              : [],
                            ccEmails,
                            bccEmails,
                            expectedVersion: draftConflict.serverVersion,
                            forceOverwrite: true,
                          }),
                        })
                          .then((r) => r.json())
                          .then((d) => {
                            if (d.draft?.version) setDraftVersion(d.draft.version);
                            setDraftConflict(null);
                          });
                      }}
                      className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-red-700 cursor-pointer"
                    >
                      Keep Mine
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (draftConflict.serverDraft?.bodyHtml) {
                          setReplyHtml(draftConflict.serverDraft.bodyHtml);
                          setReplyText(
                            draftConflict.serverDraft.bodyHtml
                              .replace(/<[^>]*>/g, " ")
                              .trim()
                          );
                          setCcEmails(draftConflict.serverDraft.ccEmails || []);
                          setBccEmails(draftConflict.serverDraft.bccEmails || []);
                          setDraftVersion(draftConflict.serverVersion);
                        }
                        setDraftConflict(null);
                      }}
                      className="rounded border border-red-300 bg-white px-2 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                    >
                      Load Server Version
                    </button>
                  </div>
                </div>
              )}

              {/* Mode Selector + Saved Reply Button */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setComposerMode("reply")}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer",
                      composerMode === "reply"
                        ? "bg-blue-600 text-white"
                        : "text-slate-600 hover:bg-slate-100"
                    )}
                  >
                    Reply to {selectedConversation.customerName}
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerMode("note")}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer",
                      composerMode === "note"
                        ? "bg-amber-500 text-white"
                        : "text-amber-800 hover:bg-amber-100/70"
                    )}
                  >
                    Private Internal Note
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setIsKbPickerOpen(true)}
                    className="h-7 border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 gap-1.5"
                  >
                    <BookOpen className="h-3.5 w-3.5 text-emerald-600" />
                    Docs / KB
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setIsSavedRepliesOpen(true)}
                    className="h-7 border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 gap-1.5"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-blue-600" />
                    Saved Replies
                  </Button>
                </div>
              </div>

              {/* CC & BCC Recipient Picker (in Reply mode) */}
              <RecipientPicker
                toEmail={selectedConversation.customerEmail}
                ccEmails={ccEmails}
                bccEmails={bccEmails}
                onChangeCc={setCcEmails}
                onChangeBcc={setBccEmails}
                isNoteMode={composerMode === "note"}
              />

              {/* Tiptap Rich-Text Editor */}
              <TiptapEditor
                contentHtml={replyHtml}
                onChange={(html, text) => {
                  setReplyHtml(html);
                  setReplyText(text);
                  reportTyping(
                    composerMode === "note" ? "typing_note" : "typing_reply"
                  );
                }}
                mode={composerMode}
                mentionMembers={
                  composerMode === "note" ? assignableAgents : undefined
                }
                placeholder={
                  composerMode === "note"
                    ? "Write a private note for your team (type @ to mention a teammate, markdown & screenshots supported)..."
                    : `Write a reply to ${selectedConversation.customerName}...`
                }
                onUploadImage={handleUploadImageForEditor}
                minHeight="140px"
              />

              {/* Uploaded attachments preview badges */}
              {attachedFiles.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {attachedFiles.map((f, idx) => (
                    <div
                      key={f.id || idx}
                      className="inline-flex items-center gap-1.5 rounded border border-blue-200 bg-blue-50/70 px-2.5 py-1 text-xs text-blue-900 group"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const previewList = attachedFiles.map((att) => ({
                            id: att.id,
                            name: att.name,
                            size: att.size,
                            signedUrl: att.signedUrl,
                          }));
                          setPreviewModalState({
                            isOpen: true,
                            attachments: previewList,
                            initialIndex: idx,
                          });
                        }}
                        className="flex items-center gap-1.5 hover:underline text-left cursor-pointer"
                        title="Click to preview file"
                      >
                        <Paperclip className="h-3 w-3 text-blue-600 shrink-0" />
                        <span className="font-medium max-w-[160px] truncate">
                          {f.name}
                        </span>
                        <span className="text-[10px] text-blue-500 shrink-0">
                          ({(f.size / 1024).toFixed(0)} KB)
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const fileToRemove = f;
                          setAttachedFiles((prev) =>
                            prev.filter((_, i) => i !== idx)
                          );
                          if (fileToRemove.id) {
                            try {
                              await fetch(`/api/storage/${fileToRemove.id}`, {
                                method: "DELETE",
                              });
                            } catch (e) {
                              console.warn("Failed to delete draft attachment:", e);
                            }
                          }
                        }}
                        className="ml-1 text-slate-400 hover:text-red-600 px-0.5 rounded cursor-pointer font-bold"
                        title="Remove attachment"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Composer Footer: Attach file + Draft Status + Send Action */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-3">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isUploadingFile}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-8 text-xs"
                  >
                    <Paperclip className="h-3.5 w-3.5 mr-1" />
                    <span>
                      {isUploadingFile ? "Uploading..." : "Attach File"}
                    </span>
                  </Button>

                  {/* Draft autosave feedback indicator */}
                  {draftLastSaved && (
                    <span className="text-[11px] text-slate-400">
                      Draft autosaved in DB
                    </span>
                  )}
                  {isDraftRestored && !draftLastSaved && (
                    <span className="text-[11px] text-blue-600 font-medium">
                      Restored in-progress draft
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {/* Status on Send Selector (Reply mode only) */}
                  {composerMode === "reply" && (
                    <select
                      value={statusOnSend}
                      onChange={(e) =>
                        setStatusOnSend(
                          e.target.value as "closed" | "pending" | "open"
                        )
                      }
                      className="h-8 rounded border border-slate-200 bg-white px-2 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
                    >
                      <option value="closed">Send & Close</option>
                      <option value="pending">Send & Pending</option>
                      <option value="open">Send & Keep Open</option>
                    </select>
                  )}

                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setComposerMode(null);
                      // Discard local & server draft
                      try {
                        window.localStorage.removeItem(
                          `hs_local_draft_${selectedConversation.id}`
                        );
                      } catch { }
                      fetch(
                        `/api/conversations/${selectedConversation.id}/draft`,
                        { method: "DELETE" }
                      )
                        .then(() => notifyCountsChanged())
                        .catch(() => { });
                      setReplyHtml("");
                      setReplyText("");
                      setDraftLastSaved(null);
                      setIsDraftRestored(false);
                    }}
                    className="h-8 text-xs text-slate-500"
                  >
                    Discard
                  </Button>

                  {composerMode === "reply" ? (
                    <div className="relative inline-flex items-center rounded-md shadow-2xs" ref={scheduleMenuRef}>
                      <Button
                        variant="default"
                        size="sm"
                        disabled={isSendingReply || !replyHtml.trim()}
                        onClick={handleSendReply}
                        className="h-8 rounded-r-none text-xs font-semibold"
                      >
                        {scheduledSendAt ? (
                          <>
                            <Clock className="h-3.5 w-3.5 mr-1 text-amber-300 animate-pulse" />
                            <span>
                              {isSendingReply
                                ? "Scheduling..."
                                : `Schedule (${formatScheduledTime(scheduledSendAt)})`}
                            </span>
                          </>
                        ) : (
                          <>
                            <Send className="h-3.5 w-3.5 mr-1" />
                            <span>
                              {isSendingReply ? "Sending..." : "Send Reply (15s Undo)"}
                            </span>
                          </>
                        )}
                      </Button>
                      <button
                        type="button"
                        onClick={() => setIsScheduleMenuOpen((prev) => !prev)}
                        disabled={isSendingReply || !replyHtml.trim()}
                        className="h-8 rounded-r-md border-l border-blue-500 bg-blue-600 px-1.5 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                        title="Schedule Send Options"
                      >
                        <ChevronDown className="h-3.5 w-3.5" />
                      </button>

                      {/* Schedule Send Dropdown Popover (Feature 6) */}
                      {isScheduleMenuOpen && (
                        <div className="absolute right-0 bottom-full mb-1.5 z-50 w-64 rounded-lg border border-slate-200 bg-white p-2 shadow-xl ring-1 ring-slate-900/5 text-xs animate-in fade-in">
                          <div className="px-2 py-1 text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                            Schedule Delivery
                          </div>
                          <div className="space-y-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setScheduledSendAt(null);
                                setIsScheduleMenuOpen(false);
                              }}
                              className={cn(
                                "flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-slate-700 hover:bg-slate-100 cursor-pointer",
                                !scheduledSendAt && "bg-blue-50 font-semibold text-blue-700"
                              )}
                            >
                              <span>Send Now (15s Undo)</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                const tomorrow = new Date();
                                tomorrow.setDate(tomorrow.getDate() + 1);
                                tomorrow.setHours(9, 0, 0, 0);
                                setScheduledSendAt(tomorrow.toISOString());
                                setIsScheduleMenuOpen(false);
                              }}
                              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              <span>Tomorrow morning (9:00 AM)</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                const tomorrow = new Date();
                                tomorrow.setDate(tomorrow.getDate() + 1);
                                tomorrow.setHours(14, 0, 0, 0);
                                setScheduledSendAt(tomorrow.toISOString());
                                setIsScheduleMenuOpen(false);
                              }}
                              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              <span>Tomorrow afternoon (2:00 PM)</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                const nextMon = new Date();
                                const daysUntilMonday = ((1 + 7 - nextMon.getDay()) % 7) || 7;
                                nextMon.setDate(nextMon.getDate() + daysUntilMonday);
                                nextMon.setHours(9, 0, 0, 0);
                                setScheduledSendAt(nextMon.toISOString());
                                setIsScheduleMenuOpen(false);
                              }}
                              className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              <span>Monday morning (9:00 AM)</span>
                            </button>
                          </div>

                          <div className="mt-2 border-t border-slate-100 pt-2">
                            <label className="block px-2 text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
                              Custom Date & Time
                            </label>
                            <div className="flex items-center gap-1.5 px-1">
                              <input
                                type="datetime-local"
                                value={customScheduleInput}
                                onChange={(e) => setCustomScheduleInput(e.target.value)}
                                className="h-7 w-full rounded border border-slate-200 px-1.5 text-[11px] text-slate-800 focus:border-blue-500 focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={!customScheduleInput}
                                onClick={() => {
                                  const customDate = new Date(customScheduleInput);
                                  if (isNaN(customDate.getTime()) || customDate.getTime() <= Date.now()) {
                                    alert("Please choose a future date & time.");
                                    return;
                                  }
                                  setScheduledSendAt(customDate.toISOString());
                                  setIsScheduleMenuOpen(false);
                                }}
                                className="h-7 shrink-0 rounded bg-blue-600 px-2 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                              >
                                Set
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <Button
                      variant="amber"
                      size="sm"
                      disabled={isSendingReply || !replyHtml.trim()}
                      onClick={handleSendReply}
                      className="h-8 text-xs font-semibold"
                    >
                      <Send className="h-3.5 w-3.5 mr-1" />
                      <span>{isSendingReply ? "Saving..." : "Add Internal Note"}</span>
                    </Button>
                  )}
                </div>
              </div>

              {/* Saved Replies Picker Dialog */}
              <SavedRepliesDialog
                isOpen={isSavedRepliesOpen}
                onClose={() => setIsSavedRepliesOpen(false)}
                onSelect={(html) => {
                  setReplyHtml((prev) =>
                    prev && prev !== "<p></p>" ? `${prev}<br/>${html}` : html
                  );
                }}
                mailboxId={selectedConversation.mailboxId}
                context={{
                  customerName: selectedConversation.customerName,
                  customerEmail: selectedConversation.customerEmail,
                  conversationNumber: selectedConversation.number,
                  subject: selectedConversation.subject,
                  agentName:
                    currentUser?.name ||
                    selectedConversation.assignedUserName ||
                    "Support Agent",
                  mailboxName:
                    selectedConversation.mailboxName || "Customer Support",
                }}
              />

              {/* Phase 8: 1-Click Knowledge Base & Internal SOP Picker */}
              <KbArticlePicker
                isOpen={isKbPickerOpen}
                onClose={() => setIsKbPickerOpen(false)}
                composerMode={composerMode}
                onInsertHtml={(html) => {
                  setReplyHtml((prev) =>
                    prev && prev !== "<p></p>" ? `${prev}${html}` : html
                  );
                }}
              />
            </div>
          )}

          {/* Linked Thread Chain */}
          <div className="relative space-y-4 before:absolute before:bottom-6 before:left-6 before:top-6 before:w-0.5 before:bg-slate-200">
            {isLoadingDetail ? (
              <div className="p-8 text-center text-xs text-slate-400">
                Loading conversation messages...
              </div>
            ) : selectedMessages.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No messages recorded in this conversation yet.
              </div>
            ) : (
              selectedMessages.map((msg, idx) => {
                if (msg.type === "line_item") {
                  return (
                    <div
                      key={msg.id}
                      className="relative z-10 flex items-center gap-3 pl-3.5 text-[11px] text-slate-500"
                    >
                      <div className="flex h-5 w-5 items-center justify-center rounded-full border border-slate-300 bg-white text-[10px] font-bold text-slate-500">
                        •
                      </div>
                      <div className="rounded-full border border-slate-200 bg-white px-3 py-1 shadow-2xs">
                        {msg.bodyText || "Conversation updated"}
                      </div>
                      <span className="text-slate-400">
                        {formatWaitingTime(msg.createdAt)}
                      </span>
                    </div>
                  );
                }

                const isNote = msg.type === "internal_note";
                const isAgent = msg.type === "agent_reply";

                return (
                  <article
                    key={msg.id}
                    className={cn(
                      "relative z-10 rounded-xl border p-4 shadow-2xs transition-colors",
                      isNote
                        ? "border-amber-200 bg-[#fffbeb]"
                        : isAgent
                          ? "border-blue-200/80 bg-white"
                          : "border-slate-200 bg-white"
                    )}
                  >
                    {/* Message Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={cn(
                            "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white",
                            isNote
                              ? "bg-amber-600"
                              : isAgent
                                ? "bg-emerald-600"
                                : "bg-blue-600"
                          )}
                        >
                          {getInitials(msg.fromName)}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-slate-900">
                              {msg.fromName}
                            </span>
                            {isNote ? (
                              <Badge variant="warning">Internal Note</Badge>
                            ) : isAgent ? (
                              <>
                                <Badge variant="success">Agent Reply</Badge>
                                {(msg.sendStatus === "queued_undo" ||
                                  msg.sendStatus === "sending") && (
                                    <span className="inline-flex items-center gap-1.5">
                                      <Badge variant="warning">
                                        {msg.sendStatus === "sending"
                                          ? "Sending..."
                                          : "Queued (15s Undo)"}
                                      </Badge>
                                      {msg.sendStatus === "queued_undo" && (
                                        <button
                                          type="button"
                                          onClick={async () => {
                                            if (!selectedId) return;
                                            try {
                                              const res = await fetch(
                                                `/api/conversations/${selectedId}/reply/scheduled/send-now`,
                                                {
                                                  method: "POST",
                                                  headers: {
                                                    "Content-Type":
                                                      "application/json",
                                                  },
                                                  body: JSON.stringify({
                                                    messageId: msg.id,
                                                  }),
                                                }
                                              );
                                              if (res.ok) {
                                                setUndoCountdown(null);
                                                setPendingSendMsgId(null);
                                                loadConversationDetail(
                                                  selectedId,
                                                  { force: true }
                                                );
                                                loadConversations({
                                                  force: true,
                                                });
                                                notifyCountsChanged();
                                              }
                                            } catch {
                                              alert(
                                                "Network error dispatching message."
                                              );
                                            }
                                          }}
                                          className="rounded bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-blue-700 cursor-pointer"
                                        >
                                          Send Now
                                        </button>
                                      )}
                                    </span>
                                  )}
                                {msg.sendStatus === "scheduled" && (
                                  <Badge variant="warning">
                                    <Clock className="h-3 w-3 mr-1 inline animate-pulse" />
                                    Scheduled for {formatScheduledTime(msg.scheduledAt)}
                                  </Badge>
                                )}
                                {msg.sendStatus === "failed" && (
                                  <Badge variant="danger">
                                    Send Failed
                                  </Badge>
                                )}
                              </>
                            ) : (
                              <Badge variant="secondary">Customer</Badge>
                            )}
                            {msg.fromEmail && (
                              <span className="text-[11px] text-slate-400">
                                &lt;{msg.fromEmail}&gt;
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-400">
                          {formatWaitingTime(msg.createdAt)}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setComposerMode("reply")}
                          className="h-6 px-2 text-[11px]"
                        >
                          <Reply className="h-3 w-3" />
                          Reply
                        </Button>
                      </div>
                    </div>

                    {/* Scheduled Delivery Card & Actions (Feature 6) */}
                    {msg.sendStatus === "scheduled" && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50/90 p-3 text-xs text-amber-900 shadow-2xs">
                        <div className="flex items-center gap-2">
                          <Clock className="h-4 w-4 text-amber-600 animate-pulse shrink-0" />
                          <div>
                            <span className="font-semibold">Scheduled Message:</span> Will send to customer on{" "}
                            <strong>{formatScheduledTime(msg.scheduledAt)}</strong>.
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              if (!confirm("Send this scheduled reply immediately?")) return;
                              try {
                                const res = await fetch(
                                  `/api/conversations/${selectedId}/reply/scheduled/send-now`,
                                  {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ messageId: msg.id }),
                                  }
                                );
                                if (res.ok) {
                                  loadConversationDetail(selectedId, { force: true });
                                  loadConversations({ force: true });
                                } else {
                                  const err = await res.json();
                                  alert(err.error || "Failed to send now.");
                                }
                              } catch {
                                alert("Network error sending message.");
                              }
                            }}
                            className="rounded bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700 transition-colors cursor-pointer"
                          >
                            Send Now
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!confirm("Cancel this scheduled send and restore it as a draft?")) return;
                              try {
                                const res = await fetch(
                                  `/api/conversations/${selectedId}/reply/undo`,
                                  {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ messageId: msg.id }),
                                  }
                                );
                                if (res.ok) {
                                  const data = await res.json();
                                  if (data.draft) {
                                    setReplyHtml(data.draft.bodyHtml || "");
                                    setReplyText(
                                      data.draft.bodyHtml
                                        ? data.draft.bodyHtml.replace(/<[^>]*>/g, " ")
                                        : ""
                                    );
                                    setCcEmails(data.draft.ccEmails || []);
                                    setBccEmails(data.draft.bccEmails || []);
                                    setComposerMode("reply");
                                  }
                                  loadConversationDetail(selectedId, { force: true });
                                  loadConversations({ force: true });
                                } else {
                                  const err = await res.json();
                                  alert(err.error || "Failed to cancel scheduled send.");
                                }
                              } catch {
                                alert("Network error cancelling message.");
                              }
                            }}
                            className="rounded border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 transition-colors cursor-pointer"
                          >
                            Cancel & Edit
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Message Body */}
                    <div
                      className="prose prose-slate mt-3 max-w-none text-xs leading-relaxed text-slate-800 space-y-2 email-content"
                      dangerouslySetInnerHTML={{
                        __html: sanitizeEmailHtml(msg.bodyHtml || msg.bodyText),
                      }}
                    />

                    {/* Attachments */}
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="mt-3.5 flex flex-wrap gap-2 border-t border-slate-100 pt-2.5">
                        {msg.attachments.map((att, attIdx) => (
                          <div
                            key={att.id || attIdx}
                            className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 text-xs text-slate-700 hover:bg-slate-100 transition-colors shadow-sm overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                const previewList = (msg.attachments || []).map((a) => ({
                                  id: a.id,
                                  name: a.fileName,
                                  size: a.sizeBytes,
                                  contentType: a.mimeType,
                                  signedUrl: a.signedUrl,
                                }));
                                setPreviewModalState({
                                  isOpen: true,
                                  attachments: previewList,
                                  initialIndex: attIdx,
                                });
                              }}
                              className="flex items-center gap-2 px-2.5 py-1 text-left hover:text-blue-600 transition-colors cursor-pointer"
                              title="Click to preview"
                            >
                              <FileText className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                              <span className="font-medium truncate max-w-[180px]">
                                {att.fileName}
                              </span>
                              <span className="text-[10px] text-slate-400 shrink-0">
                                ({(att.sizeBytes / 1024).toFixed(0)} KB)
                              </span>
                            </button>
                            {att.signedUrl && (
                              <a
                                href={att.signedUrl}
                                download={att.fileName}
                                target="_blank"
                                rel="noreferrer"
                                className="border-l border-slate-200 px-2 py-1 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
                                title="Download file"
                              >
                                <Download className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* Right-Hand Customer Context Sidebar (Phase 7: Multi-Email, CRM Notes, Previous Tickets) */}
      <CustomerContextSidebar
        customerId={selectedConversation.customerId}
        customerEmail={selectedConversation.customerEmail}
        customerName={selectedConversation.customerName}
        currentConversationId={selectedConversation.id}
        customFields={selectedConversation.customFields}
        onSelectConversation={(id) => selectConversation(id)}
      />
      {newComposeModalNode}

      {/* Merge Duplicate Conversation Modal (Phase 6) */}
      {isMergeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <GitMerge className="h-4 w-4 text-blue-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  Merge Conversation into #{selectedConversation.number}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsMergeModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="rounded-lg border border-blue-100 bg-blue-50/70 px-3 py-2 text-xs text-blue-900">
              Select a source conversation below. All of its messages, attachments, internal notes, and tags will move into{" "}
              <strong>#{selectedConversation.number}</strong>, and the source ticket will be closed.
            </p>

            <form onSubmit={handleConfirmMergeConversation} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Find Conversation to Merge (by #Number, Subject, or Email)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={mergeSearchQuery}
                    onChange={(e) => {
                      const val = e.target.value;
                      setMergeSearchQuery(val);
                      loadMergeCandidates(val);
                    }}
                    placeholder="e.g. 1042 or billing or customer@..."
                    className="h-8 flex-1 rounded-md border border-slate-200 px-2.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                {mergeCandidates.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-400">
                    No other active conversations match your search.
                  </div>
                ) : (
                  mergeCandidates.map((cand) => {
                    const isPicked = selectedMergeSourceId === cand.id;
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => setSelectedMergeSourceId(cand.id)}
                        className={cn(
                          "flex w-full items-start justify-between gap-2 px-3 py-2 text-left text-xs transition-colors cursor-pointer",
                          isPicked ? "bg-blue-50" : "hover:bg-slate-50"
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-700">
                              #{cand.number}
                            </span>
                            <span className="truncate font-semibold text-slate-900">
                              {cand.subject}
                            </span>
                          </div>
                          <p className="truncate text-[11px] text-slate-500">
                            {cand.customerName} &lt;{cand.customerEmail}&gt;
                          </p>
                        </div>
                        {isPicked && (
                          <Check className="h-4 w-4 shrink-0 text-blue-600 mt-0.5" />
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsMergeModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={!selectedMergeSourceId || isMergingConversation}
                >
                  <GitMerge className="h-3.5 w-3.5 mr-1" />
                  {isMergingConversation ? "Merging..." : "Confirm Merge"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Clickable Real-Time Customer Reply Toast */}
      {replyToast && (
        <div className="fixed bottom-4 right-4 z-50 w-80 rounded-xl border border-blue-200 bg-white p-3.5 shadow-xl ring-1 ring-slate-900/5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                <span className="h-2 w-2 shrink-0 rounded-full bg-blue-600" />
                <span className="truncate">
                  Customer replied
                  {replyToast.conversationNumber
                    ? ` on #${replyToast.conversationNumber}`
                    : ""}
                </span>
              </div>
              <p className="mt-0.5 truncate text-[11px] font-medium text-slate-700">
                {replyToast.customerName}
                {replyToast.subject ? ` · ${replyToast.subject}` : ""}
              </p>
              {replyToast.preview && (
                <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">
                  {replyToast.preview}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setReplyToast(null)}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
              title="Dismiss"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-2.5 flex items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              className="h-7 text-xs"
              onClick={() => {
                const targetFolder = replyToast.assignedUserId
                  ? "mine"
                  : "unassigned";
                const targetConvId = replyToast.conversationId;
                setReplyToast(null);
                setSelectedId(targetConvId);
                router.push(
                  `/inbox?folder=${targetFolder}&conversationId=${encodeURIComponent(
                    targetConvId
                  )}`
                );
              }}
            >
              View Ticket
            </Button>
          </div>
        </div>
      )}

      {/* In-App Attachment Preview Lightbox Modal */}
      <AttachmentPreviewModal
        isOpen={previewModalState.isOpen}
        onClose={() =>
          setPreviewModalState((prev) => ({ ...prev, isOpen: false }))
        }
        attachments={previewModalState.attachments}
        initialIndex={previewModalState.initialIndex}
      />
    </div>
  );
}

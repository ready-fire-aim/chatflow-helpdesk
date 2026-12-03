/**
 * Core platform constants inspired by Help Scout & FreeScout reference architecture.
 */

export const SYSTEM_DEFAULTS = {
  MAX_AGENTS_PER_TENANT: 10,
  MAX_MAILBOXES_PER_TENANT: 10,
  UNDO_SEND_TIMEOUT_SECONDS: 15, // Matches FreeScout Conversation::UNDO_TIMOUT = 15
  MAX_ATTACHMENT_SIZE_MB: 25,
  PREVIEW_MAX_LENGTH: 255, // Matches FreeScout Conversation::PREVIEW_MAXLENGTH
  SUBJECT_MAX_LENGTH: 998, // Matches RFC 5322 & FreeScout Conversation::SUBJECT_MAXLENGTH
  MAX_AUTOMATION_DEPTH: 3,
} as const;

export const USER_ROLES = {
  ADMIN: "admin",
  TEAM_LEAD: "team_lead",
  AGENT: "agent",
  KB_EDITOR: "kb_editor",
  ANALYST: "analyst",
} as const;

export type SystemRoleSlug = (typeof USER_ROLES)[keyof typeof USER_ROLES];

export const CONVERSATION_STATUSES = {
  OPEN: "open", // Active / Open (FreeScout STATUS_ACTIVE #6ac27b)
  PENDING: "pending", // Waiting on customer (pauses SLA timer)
  CLOSED: "closed", // Resolved
  SPAM: "spam",
} as const;

export type ConversationStatus =
  (typeof CONVERSATION_STATUSES)[keyof typeof CONVERSATION_STATUSES];

export const CONVERSATION_STATES = {
  DRAFT: "draft",
  PUBLISHED: "published",
  DELETED: "deleted",
} as const;

export const CONVERSATION_PRIORITIES = {
  LOW: "low",
  NORMAL: "normal",
  HIGH: "high",
  URGENT: "urgent",
} as const;

export type ConversationPriority =
  (typeof CONVERSATION_PRIORITIES)[keyof typeof CONVERSATION_PRIORITIES];

export const MESSAGE_TYPES = {
  CUSTOMER_REPLY: "customer_reply", // FreeScout TYPE_CUSTOMER = 1
  AGENT_REPLY: "agent_reply", // FreeScout TYPE_MESSAGE = 2
  INTERNAL_NOTE: "internal_note", // FreeScout TYPE_NOTE = 3
  LINE_ITEM: "line_item", // FreeScout TYPE_LINEITEM = 4 (status/assignee/merge timeline logs)
} as const;

export type MessageType = (typeof MESSAGE_TYPES)[keyof typeof MESSAGE_TYPES];

export const MESSAGE_STATES = {
  DRAFT: "draft",
  PENDING_SEND: "pending_send", // Within 15s Undo Send window
  PUBLISHED: "published",
  REVIEW: "review", // Traffic Cop collision block state (FreeScout STATE_REVIEW)
  HIDDEN: "hidden",
} as const;

export const SLA_STATUSES = {
  ON_TRACK: "on_track",
  AT_RISK: "at_risk",
  BREACHED: "breached",
  MET: "met",
} as const;

export type SlaStatus = (typeof SLA_STATUSES)[keyof typeof SLA_STATUSES];

export const INBOX_FOLDERS = [
  { id: "unassigned", label: "Unassigned", icon: "Inbox", countKey: "unassigned" },
  { id: "mine", label: "Assigned to Me", icon: "UserCheck", countKey: "mine" },
  { id: "starred", label: "Starred", icon: "Star", countKey: "starred" },
  { id: "drafts", label: "Drafts", icon: "FileEdit", countKey: "drafts" },
  { id: "assigned", label: "Assigned", icon: "Users", countKey: "assigned" },
  { id: "open", label: "Open", icon: "Flag", countKey: "open" },
  { id: "pending", label: "Pending", icon: "Clock", countKey: "pending" },
  { id: "closed", label: "Closed", icon: "CheckCircle2", countKey: "closed" },
  { id: "spam", label: "Spam", icon: "ShieldAlert", countKey: "spam" },
  { id: "deleted", label: "Trash", icon: "Trash2", countKey: "deleted" },
] as const;


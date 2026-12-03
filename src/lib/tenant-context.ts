import {
  CONVERSATION_PRIORITIES,
  CONVERSATION_STATUSES,
  MESSAGE_TYPES,
  SLA_STATUSES,
  USER_ROLES,
} from "./constants";

export interface TenantWorkspace {
  id: string;
  name: string;
  slug: string;
  planTier: string;
  maxAgents: number;
  activeAgentsCount: number;
  maxMailboxes: number;
  connectedMailboxesCount: number;
  defaultTimezone: string;
  sessionTimeoutMinutes?: number;
  idleTimeoutMinutes?: number;
  allowAgentPersonalSignatures?: boolean;
}

export interface ConnectedMailboxSummary {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  purpose: string;
  status: "connected" | "sync_issue" | "reauth_required";
  lastSyncAt: string;
  watchExpiresInDays: number;
  unassignedCount: number;
  openCount: number;
}

export interface SampleConversationItem {
  id: string;
  organizationId: string;
  number: number;
  mailboxId: string;
  mailboxName: string;
  mailboxEmail: string;
  customerName: string;
  customerEmail: string;
  customerCompany: string;
  customerJobTitle: string;
  customerTotalConversations: number;
  subject: string;
  preview: string;
  status: (typeof CONVERSATION_STATUSES)[keyof typeof CONVERSATION_STATUSES];
  priority: (typeof CONVERSATION_PRIORITIES)[keyof typeof CONVERSATION_PRIORITIES];
  assignedUserName: string | null;
  assignedTeamName: string | null;
  tags: Array<{ name: string; color: string }>;
  hasAttachments: boolean;
  isStarred: boolean;
  isUnread: boolean;
  lastReplyAt: string;
  slaStatus: (typeof SLA_STATUSES)[keyof typeof SLA_STATUSES];
  slaRemainingLabel: string;
  slaPolicyName: string;
  viewers: Array<{ name: string; isReplying: boolean }>;
  threads: Array<{
    id: string;
    type: (typeof MESSAGE_TYPES)[keyof typeof MESSAGE_TYPES];
    authorName: string;
    authorEmail?: string;
    authorRole?: string;
    timestamp: string;
    bodyHtml: string;
    rfcMessageId?: string;
    inReplyTo?: string;
    replyToAuthorName?: string;
    attachments?: Array<{ name: string; size: string }>;
  }>;
}

export const DEMO_TENANTS: TenantWorkspace[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Acme Cloud Support",
    slug: "acme",
    planTier: "Enterprise Multi-Tenant",
    maxAgents: 10,
    activeAgentsCount: 6,
    maxMailboxes: 10,
    connectedMailboxesCount: 4,
    defaultTimezone: "America/New_York",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Beta Logistics HQ",
    slug: "beta-logistics",
    planTier: "Growth",
    maxAgents: 10,
    activeAgentsCount: 3,
    maxMailboxes: 5,
    connectedMailboxesCount: 2,
    defaultTimezone: "Europe/London",
  },
];

export const DEMO_MAILBOXES: ConnectedMailboxSummary[] = [
  {
    id: "mb-support",
    organizationId: DEMO_TENANTS[0].id,
    name: "General Support",
    email: "support@company.com",
    purpose: "General customer support & onboarding",
    status: "connected",
    lastSyncAt: "2 mins ago",
    watchExpiresInDays: 6,
    unassignedCount: 4,
    openCount: 12,
  },
  {
    id: "mb-sales",
    organizationId: DEMO_TENANTS[0].id,
    name: "Sales Inquiries",
    email: "sales@company.com",
    purpose: "Pre-sales & enterprise quotes",
    status: "connected",
    lastSyncAt: "1 min ago",
    watchExpiresInDays: 7,
    unassignedCount: 2,
    openCount: 5,
  },
  {
    id: "mb-billing",
    organizationId: DEMO_TENANTS[0].id,
    name: "Billing Support",
    email: "billing@company.com",
    purpose: "Invoices, refunds & subscriptions",
    status: "connected",
    lastSyncAt: "Just now",
    watchExpiresInDays: 6,
    unassignedCount: 1,
    openCount: 4,
  },
  {
    id: "mb-tech",
    organizationId: DEMO_TENANTS[0].id,
    name: "Technical Support",
    email: "technical@company.com",
    purpose: "API, webhook & production escalations",
    status: "sync_issue",
    lastSyncAt: "18 mins ago",
    watchExpiresInDays: 1,
    unassignedCount: 2,
    openCount: 7,
  },
];

export const DEMO_CONVERSATIONS: SampleConversationItem[] = [
  {
    id: "conv-1042",
    organizationId: DEMO_TENANTS[0].id,
    number: 1042,
    mailboxId: "mb-billing",
    mailboxName: "Billing Support",
    mailboxEmail: "billing@company.com",
    customerName: "Elena Rostova",
    customerEmail: "elena.rostova@finvantage.io",
    customerCompany: "FinVantage Corp",
    customerJobTitle: "VP of Operations",
    customerTotalConversations: 8,
    subject: "Invoice #INV-2026-889 duplicate charge on annual workspace plan",
    preview:
      "Hi team, we noticed two charges of $1,440 on our corporate Amex card this morning after upgrading seats...",
    status: CONVERSATION_STATUSES.OPEN,
    priority: CONVERSATION_PRIORITIES.HIGH,
    assignedUserName: "Sarah Jenkins",
    assignedTeamName: "Billing Team",
    tags: [
      { name: "billing", color: "#2563eb" },
      { name: "vip-enterprise", color: "#7c3aed" },
    ],
    hasAttachments: true,
    isStarred: true,
    isUnread: true,
    lastReplyAt: "10m ago",
    slaStatus: SLA_STATUSES.AT_RISK,
    slaRemainingLabel: "24m left (First Response)",
    slaPolicyName: "Billing Support SLA (4h)",
    viewers: [{ name: "Alex Rivera", isReplying: true }],
    threads: [
      {
        id: "th-1",
        type: MESSAGE_TYPES.CUSTOMER_REPLY,
        authorName: "Elena Rostova",
        authorEmail: "elena.rostova@finvantage.io",
        timestamp: "Today at 1:10 PM",
        rfcMessageId: "<msg-001@finvantage.io>",
        bodyHtml:
          "<p>Hi Billing Support,</p><p>We upgraded our workspace from 6 to 10 agent seats this morning and noticed two separate charges of <strong>$1,440.00</strong> on our corporate card ending in 4019.</p><p>Could you please void or refund the duplicate transaction and send an updated paid invoice PDF?</p><p>Thanks,<br/>Elena Rostova<br/>VP of Operations, FinVantage Corp</p>",
        attachments: [
          { name: "INV-2026-889-Statement.pdf", size: "248 KB" },
        ],
      },
      {
        id: "th-2",
        type: MESSAGE_TYPES.LINE_ITEM,
        authorName: "Workflow Engine",
        timestamp: "Today at 1:10 PM",
        bodyHtml:
          "Rule <strong>Auto-Route Billing Mailbox</strong> assigned conversation to <strong>Billing Team</strong>, set priority to <strong>High</strong>, and applied <strong>Billing Support SLA</strong>.",
      },
      {
        id: "th-2b",
        type: MESSAGE_TYPES.AGENT_REPLY,
        authorName: "Sarah Jenkins",
        authorEmail: "billing@company.com",
        authorRole: USER_ROLES.AGENT,
        timestamp: "Today at 1:25 PM",
        rfcMessageId: "<reply-1042-1@company.com>",
        inReplyTo: "<msg-001@finvantage.io>",
        replyToAuthorName: "Elena Rostova (#th-1)",
        bodyHtml:
          "<p>Hi Elena,</p><p>Thank you for reaching out! I am checking our Stripe payment logs right now with our billing lead to verify the duplicate capture on card ending in 4019. I will follow up with the refund confirmation shortly.</p><p>Best regards,<br/>Sarah Jenkins · Billing Support</p>",
      },
      {
        id: "th-2c",
        type: MESSAGE_TYPES.CUSTOMER_REPLY,
        authorName: "Elena Rostova",
        authorEmail: "elena.rostova@finvantage.io",
        timestamp: "Today at 1:42 PM",
        rfcMessageId: "<msg-002@finvantage.io>",
        inReplyTo: "<reply-1042-1@company.com>",
        replyToAuthorName: "Sarah Jenkins (#th-2b)",
        bodyHtml:
          "<p>Thanks Sarah! Also please make sure our billing address on the updated receipt shows our new Austin, TX headquarters.</p>",
      },
      {
        id: "th-3",
        type: MESSAGE_TYPES.INTERNAL_NOTE,
        authorName: "Alex Rivera",
        authorRole: USER_ROLES.TEAM_LEAD,
        timestamp: "Today at 1:55 PM",
        inReplyTo: "<msg-002@finvantage.io>",
        replyToAuthorName: "Elena Rostova (#th-2c)",
        bodyHtml:
          "<p><strong>@Sarah Jenkins</strong> I checked Stripe — the first charge was an auth hold that got captured twice due to a webhook retry. I've already issued refund <code>re_3Q9xLm2</code> and updated the Austin TX address. Feel free to send her the confirmation receipt!</p>",
      },
    ],
  },
  {
    id: "conv-1041",
    organizationId: DEMO_TENANTS[0].id,
    number: 1041,
    mailboxId: "mb-support",
    mailboxName: "General Support",
    mailboxEmail: "support@company.com",
    customerName: "Marcus Vance",
    customerEmail: "mvance@northstar.dev",
    customerCompany: "NorthStar Labs",
    customerJobTitle: "Lead Platform Engineer",
    customerTotalConversations: 3,
    subject: "Google Workspace OAuth Pub/Sub webhook verification question",
    preview:
      "When configuring the push subscription in Google Cloud Console, which service account needs Pub/Sub Publisher...",
    status: CONVERSATION_STATUSES.OPEN,
    priority: CONVERSATION_PRIORITIES.URGENT,
    assignedUserName: null,
    assignedTeamName: "Technical Tier 2",
    tags: [
      { name: "google-workspace", color: "#059669" },
      { name: "onboarding", color: "#d97706" },
    ],
    hasAttachments: false,
    isStarred: false,
    isUnread: true,
    lastReplyAt: "32m ago",
    slaStatus: SLA_STATUSES.ON_TRACK,
    slaRemainingLabel: "1h 28m left",
    slaPolicyName: "Priority Support SLA (2h)",
    viewers: [],
    threads: [
      {
        id: "th-10",
        type: MESSAGE_TYPES.CUSTOMER_REPLY,
        authorName: "Marcus Vance",
        authorEmail: "mvance@northstar.dev",
        timestamp: "Today at 1:18 PM",
        bodyHtml:
          "<p>Hello,</p><p>We are connecting our 4 Google Workspace mailboxes and setting up the Cloud Pub/Sub topic. Can you confirm the exact principal we need to grant <code>Pub/Sub Publisher</code> to on the topic?</p>",
      },
    ],
  },
  {
    id: "conv-1040",
    organizationId: DEMO_TENANTS[0].id,
    number: 1040,
    mailboxId: "mb-support",
    mailboxName: "General Support",
    mailboxEmail: "support@company.com",
    customerName: "Hannah Abbott",
    customerEmail: "hannah@greenleaf.co",
    customerCompany: "Greenleaf Retail",
    customerJobTitle: "Customer Experience Manager",
    customerTotalConversations: 14,
    subject: "Migrating 45,000 historical tickets from Help Scout v2 API",
    preview:
      "Thank you! The test import brought over all our tags, threads, and inline images cleanly. Ready for delta sync...",
    status: CONVERSATION_STATUSES.PENDING,
    priority: CONVERSATION_PRIORITIES.NORMAL,
    assignedUserName: "Sarah Jenkins",
    assignedTeamName: "General Support",
    tags: [{ name: "migration", color: "#0284c7" }],
    hasAttachments: false,
    isStarred: true,
    isUnread: false,
    lastReplyAt: "2h ago",
    slaStatus: SLA_STATUSES.ON_TRACK,
    slaRemainingLabel: "Paused (Waiting on Customer)",
    slaPolicyName: "Standard Support SLA (8h)",
    viewers: [],
    threads: [
      {
        id: "th-20",
        type: MESSAGE_TYPES.CUSTOMER_REPLY,
        authorName: "Hannah Abbott",
        authorEmail: "hannah@greenleaf.co",
        timestamp: "Today at 11:30 AM",
        bodyHtml:
          "<p>Thank you! The test import brought over all our tags, threads, and inline images cleanly. We will schedule the final Delta Sync cutover for Friday at 6 PM EST.</p>",
      },
    ],
  },
  {
    id: "conv-1039",
    organizationId: DEMO_TENANTS[0].id,
    number: 1039,
    mailboxId: "mb-sales",
    mailboxName: "Sales Inquiries",
    mailboxEmail: "sales@company.com",
    customerName: "David Kim",
    customerEmail: "dkim@apexglobal.com",
    customerCompany: "Apex Global Logistics",
    customerJobTitle: "IT Director",
    customerTotalConversations: 2,
    subject: "Custom domain SSL for Knowledge Base Help Center (help.apexglobal.com)",
    preview:
      "Resolved — CNAME record verified and Let's Encrypt certificate provisioned.",
    status: CONVERSATION_STATUSES.CLOSED,
    priority: CONVERSATION_PRIORITIES.LOW,
    assignedUserName: "Alex Rivera",
    assignedTeamName: "Sales Engineering",
    tags: [{ name: "knowledge-base", color: "#4f46e5" }],
    hasAttachments: false,
    isStarred: false,
    isUnread: false,
    lastReplyAt: "Yesterday",
    slaStatus: SLA_STATUSES.MET,
    slaRemainingLabel: "SLA Met (18m)",
    slaPolicyName: "Standard Support SLA (8h)",
    viewers: [],
    threads: [],
  },
];


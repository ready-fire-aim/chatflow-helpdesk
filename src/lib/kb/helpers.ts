import { createHash } from "crypto";
import { and, asc, count, eq, lte } from "drizzle-orm";
import { db, getTenantDb } from "@/db";
import {
  kbArticleRevisions,
  kbArticles,
  kbCategories,
  kbCollections,
  knowledgeBases,
  mailboxes,
  organizations,
} from "@/db/schema";

import {
  getServerCached,
  setServerCached,
} from "@/lib/server-ttl-cache";

export const DEFAULT_ORG_ID = "11111111-1111-4111-8111-111111111111";

export function slugifyKb(input: string, fallback = "item"): string {
  const clean = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return clean || fallback;
}

export function stripHtmlToExcerpt(html: string, maxLen = 200): string {
  const plain = html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxLen) return plain;
  return `${plain.slice(0, maxLen - 1).trim()}…`;
}

export function computeVisitorHash(ip: string | null, userAgent: string | null): string {
  const raw = `${ip || "0.0.0.0"}|${userAgent || "unknown"}`;
  return createHash("sha256").update(raw).digest("hex").slice(0, 48);
}

/**
 * Automatically transitions any `scheduled` articles whose `scheduledPublishAt`
 * timestamp has passed into `published` status.
 */
export async function promoteScheduledArticles(orgId?: string) {
  if (!orgId) return;
  const cacheKey = `kb:promo:${orgId}`;
  if (getServerCached<boolean>(cacheKey)) return;
  setServerCached(cacheKey, true, 60_000);
  try {
    const now = new Date();
    const tenantDb = getTenantDb(orgId);
    await tenantDb
      .update(kbArticles)
      .set({
        status: "published",
        publishedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(kbArticles.organizationId, orgId),
          eq(kbArticles.status, "scheduled"),
          lte(kbArticles.scheduledPublishAt, now)
        )
      );
  } catch {
    // Non-fatal background promotion
  }
}

/**
 * Seeds starter collections, categories, public guides, and an Internal SOP
 * on the primary Knowledge Base if it currently has <= 1 article.
 */
async function ensureStarterKbContent(
  orgId: string,
  kbId: string,
  authorUserId?: string | null
) {
  const tenantDb = getTenantDb(orgId);
  const [articleCountRow] = await tenantDb
    .select({ total: count() })
    .from(kbArticles)
    .where(
      and(
        eq(kbArticles.organizationId, orgId),
        eq(kbArticles.knowledgeBaseId, kbId)
      )
    );

  if (Number(articleCountRow?.total || 0) > 1) {
    return;
  }

  // Ensure the 3 core collections exist
  const collectionSpecs = [
    {
      name: "Getting Started & Google Workspace",
      slug: "getting-started",
      description:
        "Connect multiple Gmail accounts, configure OAuth 2.0, and enable real-time Cloud Pub/Sub push notifications.",
      sortOrder: 1,
      visibility: "public",
    },
    {
      name: "Shared Inbox & Agent Collaboration",
      slug: "shared-inbox-collaboration",
      description:
        "Use Traffic Cop collision detection, 15-second Undo Send, internal notes, @mentions, and conversation merging.",
      sortOrder: 2,
      visibility: "public",
    },
    {
      name: "SLAs, Business Hours & Workflows",
      slug: "slas-and-workflows",
      description:
        "Configure timezone-aware business calendars, Pending pause rules, and automated escalation workflows.",
      sortOrder: 3,
      visibility: "public",
    },
  ];

  const colBySlug = new Map<string, string>();
  for (const spec of collectionSpecs) {
    const [col] = await tenantDb
      .insert(kbCollections)
      .values({
        organizationId: orgId,
        knowledgeBaseId: kbId,
        name: spec.name,
        slug: spec.slug,
        description: spec.description,
        icon: "BookOpen",
        sortOrder: spec.sortOrder,
        visibility: spec.visibility,
      })
      .onConflictDoUpdate({
        target: [kbCollections.knowledgeBaseId, kbCollections.slug],
        set: {
          description: spec.description,
          sortOrder: spec.sortOrder,
          updatedAt: new Date(),
        },
      })
      .returning();

    if (col) colBySlug.set(spec.slug, col.id);
  }

  const gettingStartedColId = colBySlug.get("getting-started") || null;
  const inboxColId = colBySlug.get("shared-inbox-collaboration") || null;
  const slaColId = colBySlug.get("slas-and-workflows") || null;

  const starterArticles = [
    {
      collectionId: gettingStartedColId,
      title: "Connecting Multiple Google Workspace Mailboxes via OAuth 2.0",
      slug: "connecting-multiple-google-workspace-mailboxes",
      excerpt:
        "Step-by-step guide to connecting support@, billing@, and sales@ with Cloud Pub/Sub real-time push and AES-256-GCM encrypted tokens.",
      contentHtml:
        "<h2>Overview</h2><p>Each connected Google Workspace mailbox maintains its own isolated OAuth 2.0 refresh token encrypted with AES-256-GCM, a dedicated Gmail <code>historyId</code> cursor, and an automated daily watch renewal job.</p><h2>Step 1: Authorize Google Workspace</h2><p>Navigate to <strong>Mailboxes → Connect Gmail Mailbox</strong> and complete the Google OAuth consent flow using the least-privilege <code>gmail.modify</code> scope.</p><h3>Real-Time Cloud Pub/Sub Push</h3><p>Incoming customer emails trigger an instant webhook push that enqueues an incremental sync job without polling delays.</p>",
      status: "published",
      visibility: "public",
      keywords: ["gmail", "oauth", "google workspace", "pubsub", "mailbox"],
      viewsCount: 342,
      helpfulCount: 48,
      notHelpfulCount: 2,
      linkedInConversationsCount: 19,
    },
    {
      collectionId: inboxColId,
      title: "Traffic Cop Real-Time Collision Detection & 15-Second Undo Send",
      slug: "traffic-cop-collision-detection-and-undo-send",
      excerpt:
        "Prevent duplicate agent replies with live presence indicators, Internal Note warnings, and a 15-second Undo Send window.",
      contentHtml:
        "<h2>How Traffic Cop Works</h2><p>When another agent is viewing or typing a reply on the same ticket, an amber presence banner appears above the composer in real time via Server-Sent Events (SSE).</p><h2>15-Second Undo Send Window</h2><p>Clicking <strong>Send Reply</strong> queues the outbound email for 15 seconds. Clicking <strong>Undo Send</strong> cancels the background job and restores your exact draft into the composer.</p>",
      status: "published",
      visibility: "public",
      keywords: ["traffic cop", "collision", "undo send", "draft", "composer"],
      viewsCount: 215,
      helpfulCount: 39,
      notHelpfulCount: 1,
      linkedInConversationsCount: 14,
    },
    {
      collectionId: slaColId,
      title: "How SLA Timers Pause When Conversation Status Is Pending",
      slug: "h  ow-sla-timers-pause-when-pending",
      excerpt:
        "Understand how business-hours calendars, holidays, and Pending status pauses affect First Response and Resolution SLA targets.",
      contentHtml:
        "<h2>Business Hours vs. Calendar Hours</h2><p>SLA targets count down only during active working intervals in your configured timezone and automatically skip weekends and holidays.</p><h3>Pausing on Pending</h3><p>When an agent replies and sets the ticket status to <strong>Pending</strong> (waiting on customer), the SLA timer pauses until the customer replies again.</p>",
      status: "published",
      visibility: "public",
      keywords: ["sla", "pending", "business hours", "pause", "escalation"],
      viewsCount: 184,
      helpfulCount: 31,
      notHelpfulCount: 2,
      linkedInConversationsCount: 11,
    },
    {
      collectionId: inboxColId,
      title: "Internal SOP: Handling Duplicate Charge & Refund Escalations",
      slug: "internal-sop-duplicate-charge-refund-escalations",
      excerpt:
        "Agent-only standard operating procedure for verifying Stripe/Amex invoice charges, issuing refunds, and tagging billing tickets.",
      contentHtml:
        "<h2>Agent Verification Checklist (Internal Only)</h2><p>Before issuing a refund on an annual workspace plan:</p><ul><li>Verify the invoice number in the customer's billing profile.</li><li>Apply the <code>billing</code> tag and assign to the <strong>Billing Team</strong>.</li><li>Insert the <em>Refund Processed Confirmation</em> saved reply and set status to <strong>Pending</strong>.</li></ul>",
      status: "published",
      visibility: "internal",
      keywords: ["refund", "billing", "duplicate charge", "sop", "internal"],
      viewsCount: 94,
      helpfulCount: 22,
      notHelpfulCount: 0,
      linkedInConversationsCount: 8,
    },
    {
      collectionId: gettingStartedColId,
      title: "Migrating Historical Tickets from Help Scout & FreeScout",
      slug: "migrating-historical-tickets-help-scout-freescout",
      excerpt:
        "Draft guide covering idempotent historical imports, preserving ticket numbers, and suppressing notifications on imported threads.",
      contentHtml:
        "<h2>Zero-Downtime Cutover</h2><p>Run an initial full import followed by a Delta Sync during your DNS/OAuth cutover window. All imported conversations set <code>imported = true</code> so historical threads never trigger outbound emails.</p>",
      status: "in_review",
      visibility: "private",
      keywords: ["migration", "help scout", "freescout", "import"],
      viewsCount: 18,
      helpfulCount: 4,
      notHelpfulCount: 0,
      linkedInConversationsCount: 0,
    },
  ];

  for (const item of starterArticles) {
    const [art] = await tenantDb
      .insert(kbArticles)
      .values({
        organizationId: orgId,
        knowledgeBaseId: kbId,
        collectionId: item.collectionId,
        title: item.title,
        slug: item.slug,
        excerpt: item.excerpt,
        contentHtml: item.contentHtml,
        status: item.status,
        visibility: item.visibility,
        seoTitle: item.title,
        seoDescription: item.excerpt,
        keywords: item.keywords,
        viewsCount: item.viewsCount,
        helpfulCount: item.helpfulCount,
        notHelpfulCount: item.notHelpfulCount,
        linkedInConversationsCount: item.linkedInConversationsCount,
        authorUserId: authorUserId || null,
        lastEditorUserId: authorUserId || null,
        publishedAt: item.status === "published" ? new Date() : null,
      })
      .onConflictDoUpdate({
        target: [kbArticles.knowledgeBaseId, kbArticles.slug],
        set: {
          contentHtml: item.contentHtml,
          excerpt: item.excerpt,
          keywords: item.keywords,
          updatedAt: new Date(),
        },
      })
      .returning();

    if (art) {
      const existingRevs = await tenantDb
        .select({ id: kbArticleRevisions.id })
        .from(kbArticleRevisions)
        .where(eq(kbArticleRevisions.articleId, art.id))
        .limit(1);

      if (existingRevs.length === 0) {
        await tenantDb.insert(kbArticleRevisions).values({
          organizationId: orgId,
          articleId: art.id,
          revisionNumber: 1,
          title: art.title,
          contentHtml: art.contentHtml,
          editorUserId: authorUserId || null,
          changeSummary: "Initial baseline version (v1)",
        });
      }
    }
  }
}

/**
 * Ensures the given organization has at least one Knowledge Base site.
 * If none exists yet, provisions a default Help Center site with starter collections
 * so multi-tenant workspaces work immediately.
 */
export async function ensureDefaultKnowledgeBase(
  orgId: string,
  authorUserId?: string | null
) {
  await promoteScheduledArticles(orgId);
  const tenantDb = getTenantDb(orgId);

  const existing = await tenantDb
    .select()
    .from(knowledgeBases)
    .where(eq(knowledgeBases.organizationId, orgId))
    .orderBy(asc(knowledgeBases.createdAt));

  if (existing.length > 0) {
    return existing;
  }

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  const siteName = org ? `${org.name} Help Center` : "Help Center";
  const siteSlug = org ? slugifyKb(org.slug, "help") : "help";
  const brandColor = org?.settings?.brandColor || "#2563eb";

  const [createdSite] = await tenantDb
    .insert(knowledgeBases)
    .values({
      organizationId: orgId,
      name: siteName,
      slug: siteSlug,
      brandColor,
      heroTitle: "How can we help you today?",
      heroSubtitle:
        "Search step-by-step guides, troubleshooting articles, and product FAQs.",
      contactSupportEnabled: true,
      defaultVisibility: "public",
      isActive: true,
    })
    .onConflictDoUpdate({
      target: [knowledgeBases.organizationId, knowledgeBases.slug],
      set: { updatedAt: new Date() },
    })
    .returning();

  return [createdSite];
}

/**
 * Resolves a public Help Center portal from either:
 * 1) `/help/[organizationSlug]` (with optional `?kb=[kbSlug]` for multi-brand tenants), or
 * 2) `/help/[kbSlug]` directly.
 */
export async function resolvePublicPortal(
  slugParam: string,
  requestedKbSlug?: string | null
) {
  const cleanSlug = slugParam.trim().toLowerCase();

  // 1. Check if slug matches an Organization slug
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.slug, cleanSlug))
    .limit(1);

  if (org) {
    const tenantDb = getTenantDb(org.id);
    const [sites, [firstMailbox]] = await Promise.all([
      ensureDefaultKnowledgeBase(org.id),
      tenantDb
        .select({ email: mailboxes.email })
        .from(mailboxes)
        .where(eq(mailboxes.organizationId, org.id))
        .orderBy(asc(mailboxes.createdAt))
        .limit(1),
    ]);
    const activeSites = sites.filter((s) => s.isActive);
    const pool = activeSites.length > 0 ? activeSites : sites;

    const selectedSite = requestedKbSlug
      ? pool.find((s) => s.slug === requestedKbSlug.toLowerCase()) || pool[0]
      : pool[0];

    return {
      organization: org,
      site: selectedSite,
      siblingSites: activeSites,
      portalSlug: org.slug,
      supportEmail: firstMailbox?.email || null,
    };
  }

  // 2. Fallback: Check if slug matches an active Knowledge Base slug directly
  const [directSite] = await db
    .select()
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.slug, cleanSlug),
        eq(knowledgeBases.isActive, true)
      )
    )
    .limit(1);

  if (!directSite) {
    return null;
  }

  const [siteOrg] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, directSite.organizationId))
    .limit(1);

  if (!siteOrg) {
    return null;
  }

  await promoteScheduledArticles(siteOrg.id);

  const siteTenantDb = getTenantDb(siteOrg.id);
  const [siblingSites, [firstMailbox]] = await Promise.all([
    siteTenantDb
      .select()
      .from(knowledgeBases)
      .where(
        and(
          eq(knowledgeBases.organizationId, siteOrg.id),
          eq(knowledgeBases.isActive, true)
        )
      )
      .orderBy(asc(knowledgeBases.createdAt)),
    siteTenantDb
      .select({ email: mailboxes.email })
      .from(mailboxes)
      .where(eq(mailboxes.organizationId, siteOrg.id))
      .orderBy(asc(mailboxes.createdAt))
      .limit(1),
  ]);

  return {
    organization: siteOrg,
    site: directSite,
    siblingSites,
    portalSlug: directSite.slug,
    supportEmail: firstMailbox?.email || null,
  };
}

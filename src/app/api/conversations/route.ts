import { NextRequest, NextResponse } from "next/server";
import { and, count, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { getTenantDb, ciLike } from "@/db";
import { nextConversationNumber, withTransaction } from "@/db/transaction";
import {
  conversationDrafts,
  conversations,
  conversationSlaTracking,
  conversationTags,
  customerEmails,
  customers,
  mailboxes,
  messages,
  savedInboxViews,
  slaPolicies,
  tags,
  users,
} from "@/db/schema";
import { calculateSlaStatus } from "@/lib/sla/calculator";
import { getServerSession } from "@/lib/auth-session";
import { canUserAccessMailbox, getUserPermittedMailboxIds } from "@/lib/permissions";
import { emitDomainEvent } from "@/lib/events/outbox";
import { enqueueTenantJob } from "@/workers/boss";
import { scheduleInProcessOutboundDispatch } from "@/workers/email-outbound";
import { QUEUE_NAMES } from "@/workers/queues";
import { sanitizeEmailHtml } from "@/lib/security/sanitize-html";
import { resolvePublicOrigin } from "@/lib/public-origin";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    // 1. Mailbox permissions check
    const permittedMailboxIds = await getUserPermittedMailboxIds(session.userId, orgId);
    if (permittedMailboxIds !== null && permittedMailboxIds.length === 0) {
      return NextResponse.json({
        conversations: [],
        total: 0,
        page: 1,
        limit: 25,
        totalPages: 0,
      });
    }

    const { searchParams } = request.nextUrl;
    const mailboxId = searchParams.get("mailboxId");
    const folder = searchParams.get("folder") || "unassigned";
    const tagParam = searchParams.get("tag")?.trim() || "";
    const viewId = searchParams.get("viewId")?.trim() || "";
    const q = searchParams.get("q")?.trim() || "";
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "25", 10)));
    const offset = (page - 1) * limit;

    // 2. Build where conditions
    const conditions = [eq(conversations.organizationId, orgId)];

    // Scoped permitted mailboxes
    if (permittedMailboxIds !== null) {
      conditions.push(inArray(conversations.mailboxId, permittedMailboxIds));
    }

    // Mailbox filter
    if (mailboxId && mailboxId !== "all") {
      conditions.push(eq(conversations.mailboxId, mailboxId));
    }

    // Custom Saved View filter (?viewId=...) or Tag filter (?tag=...) or Folder condition
    if (viewId) {
      const [viewRow] = await db
        .select()
        .from(savedInboxViews)
        .where(
          and(
            eq(savedInboxViews.id, viewId),
            eq(savedInboxViews.organizationId, orgId)
          )
        )
        .limit(1);

      conditions.push(eq(conversations.state, "published"));
      if (viewRow?.filters) {
        if (
          Array.isArray(viewRow.filters.statuses) &&
          viewRow.filters.statuses.length > 0
        ) {
          conditions.push(
            inArray(conversations.status, viewRow.filters.statuses)
          );
        }
        if (
          Array.isArray(viewRow.filters.priorities) &&
          viewRow.filters.priorities.length > 0
        ) {
          conditions.push(
            inArray(conversations.priority, viewRow.filters.priorities)
          );
        }
        if (
          Array.isArray(viewRow.filters.mailboxIds) &&
          viewRow.filters.mailboxIds.length > 0
        ) {
          conditions.push(
            inArray(conversations.mailboxId, viewRow.filters.mailboxIds)
          );
        }
      }
    } else if (tagParam) {
      conditions.push(
        eq(conversations.state, "published"),
        sql`EXISTS (
          SELECT 1 FROM conversation_tags ct
          INNER JOIN tags t ON ct.tag_id = t.id
          WHERE ct.organization_id = ${orgId}
            AND ct.conversation_id = ${conversations.id}
            AND (t.name = ${tagParam} OR t.slug = ${tagParam})
        )`
      );
    } else {
      // Folder condition
      switch (folder) {
      case "unassigned":
        conditions.push(
          isNull(conversations.assignedUserId),
          sql`(${conversations.lastReplyFrom} IS NULL OR ${conversations.lastReplyFrom} != 'user')`,
          inArray(conversations.status, ["open", "pending"]),
          eq(conversations.state, "published")
        );
        break;
      case "mine":
        conditions.push(
          eq(conversations.assignedUserId, session.userId),
          sql`(${conversations.lastReplyFrom} IS NULL OR ${conversations.lastReplyFrom} != 'user')`,
          inArray(conversations.status, ["open", "pending"]),
          eq(conversations.state, "published")
        );
        break;
      case "starred":
        conditions.push(
          eq(conversations.isStarred, true),
          eq(conversations.state, "published")
        );
        break;
      case "drafts": {
        conditions.push(
          or(
            eq(conversations.state, "draft"),
            sql`EXISTS (
              SELECT 1 FROM conversation_drafts cd
              WHERE cd.organization_id = ${orgId}
                AND cd.user_id = ${session.userId}
                AND cd.conversation_id = ${conversations.id}
            )`
          )!
        );
        break;
      }
      case "needs-attention":
        conditions.push(
          isNotNull(conversations.customerWaitingSince),
          inArray(conversations.status, ["open", "pending"]),
          eq(conversations.state, "published")
        );
        break;
      case "assigned":
        conditions.push(
          isNotNull(conversations.assignedUserId),
          sql`(${conversations.lastReplyFrom} IS NULL OR ${conversations.lastReplyFrom} != 'user')`,
          inArray(conversations.status, ["open", "pending"]),
          eq(conversations.state, "published")
        );
        break;
      case "sent":
        conditions.push(
          eq(conversations.lastReplyFrom, "user"),
          inArray(conversations.status, ["open", "pending"]),
          eq(conversations.state, "published")
        );
        break;
      case "open":
        conditions.push(
          eq(conversations.status, "open"),
          eq(conversations.state, "published")
        );
        break;
      case "pending":
        conditions.push(
          eq(conversations.status, "pending"),
          eq(conversations.state, "published")
        );
        break;
      case "closed":
        conditions.push(
          eq(conversations.status, "closed"),
          eq(conversations.state, "published")
        );
        break;
      case "spam":
        conditions.push(eq(conversations.status, "spam"));
        break;
      case "deleted":
        conditions.push(eq(conversations.state, "deleted"));
        break;
      case "sla-at-risk": {
        conditions.push(
          sql`EXISTS (SELECT 1 FROM conversation_sla_tracking cst WHERE cst.organization_id = ${orgId} AND cst.conversation_id = ${conversations.id} AND cst.status = 'at_risk')`,
          eq(conversations.state, "published")
        );
        break;
      }
      case "sla-breached": {
        conditions.push(
          sql`EXISTS (SELECT 1 FROM conversation_sla_tracking cst WHERE cst.organization_id = ${orgId} AND cst.conversation_id = ${conversations.id} AND cst.status = 'breached')`,
          eq(conversations.state, "published")
        );
        break;
      }
      default:
        // Default to published active tickets
        conditions.push(eq(conversations.state, "published"));
        break;
      }
    }

    // Search query filter (subject, preview, #number, customer profile, and full email message body)
    if (q) {
      const cleanNum = q.replace(/^#/, "");
      const isNum = /^\d+$/.test(cleanNum);
      const pat = `%${q}%`;

      const searchClauses = [
        ciLike(conversations.subject, pat),
        ciLike(conversations.preview, pat),
        ciLike(conversations.customerEmail, pat),
        sql`EXISTS (
          SELECT 1 FROM messages m
          WHERE m.organization_id = ${orgId}
            AND m.conversation_id = ${conversations.id}
            AND m.state <> 'hidden'
            AND (
              LOWER(m.body_text) LIKE LOWER(${pat})
              OR (m.body_text IS NULL AND LOWER(m.body_html) LIKE LOWER(${pat}))
            )
        )`,
        sql`EXISTS (
          SELECT 1 FROM customers c
          WHERE c.organization_id = ${orgId}
            AND c.id = ${conversations.customerId}
            AND (
              LOWER(c.full_name) LIKE LOWER(${pat})
              OR LOWER(c.primary_email) LIKE LOWER(${pat})
            )
        )`,
      ];

      if (isNum) {
        searchClauses.push(eq(conversations.number, parseInt(cleanNum, 10)));
      }

      conditions.push(or(...searchClauses)!);
    }

    // 3. Count total matching
    // 3 & 4. Run total count and conversation rows query in parallel
    const [[totalRow], rows] = await Promise.all([
      db
        .select({ value: count() })
        .from(conversations)
        .where(and(...conditions)),
      db
        .select({
          id: conversations.id,
          number: conversations.number,
          mailboxId: conversations.mailboxId,
          customerId: conversations.customerId,
          customerEmail: conversations.customerEmail,
          assignedUserId: conversations.assignedUserId,
          assignedTeamId: conversations.assignedTeamId,
          status: conversations.status,
          state: conversations.state,
          priority: conversations.priority,
          subject: conversations.subject,
          preview: conversations.preview,
          gmailThreadId: conversations.gmailThreadId,
          ccEmails: conversations.ccEmails,
          bccEmails: conversations.bccEmails,
          threadsCount: conversations.threadsCount,
          hasAttachments: conversations.hasAttachments,
          isStarred: conversations.isStarred,
          isReadByAgent: conversations.isReadByAgent,
          lastReplyAt: conversations.lastReplyAt,
          lastReplyFrom: conversations.lastReplyFrom,
          customerWaitingSince: conversations.customerWaitingSince,
          createdAt: conversations.createdAt,
          updatedAt: conversations.updatedAt,
          // Customer info
          customerName: customers.fullName,
          customerAvatar: customers.avatarUrl,
          // Mailbox info
          mailboxName: mailboxes.name,
          mailboxEmail: mailboxes.email,
          // Assigned agent info
          assignedUserName: users.name,
          assignedUserEmail: users.email,
        })
        .from(conversations)
        .leftJoin(customers, eq(conversations.customerId, customers.id))
        .leftJoin(mailboxes, eq(conversations.mailboxId, mailboxes.id))
        .leftJoin(users, eq(conversations.assignedUserId, users.id))
        .where(and(...conditions))
        .orderBy(desc(conversations.lastReplyAt), desc(conversations.createdAt))
        .limit(limit)
        .offset(offset),
    ]);

    const total = Number(totalRow?.value || 0);

    // 5 & 6. Query tags and SLA tracking in parallel for returned conversations
    const conversationIds = rows.map((r) => r.id);
    const tagsMap: Record<string, Array<{ id: string; name: string; color: string }>> = {};
    const slaMap: Record<
      string,
      {
        status: string;
        calculatedStatus: string;
        remainingMinutes: number;
        dueAt: Date | null;
        activeTarget: string | null;
        isBreached: boolean;
        pausedAt: Date | null;
      }
    > = {};

    if (conversationIds.length > 0) {
      const [convTags, [activePolicyCount], slaRows] = await Promise.all([
        db
          .select({
            conversationId: conversationTags.conversationId,
            tagId: tags.id,
            name: tags.name,
            color: tags.color,
          })
          .from(conversationTags)
          .innerJoin(tags, eq(conversationTags.tagId, tags.id))
          .where(inArray(conversationTags.conversationId, conversationIds)),
        db
          .select({ count: sql<number>`COUNT(*)` })
          .from(slaPolicies)
          .where(
            and(
              eq(slaPolicies.organizationId, orgId),
              eq(slaPolicies.isActive, true)
            )
          ),
        db
          .select()
          .from(conversationSlaTracking)
          .where(
            and(
              eq(conversationSlaTracking.organizationId, orgId),
              inArray(conversationSlaTracking.conversationId, conversationIds)
            )
          ),
      ]);

      for (const ct of convTags) {
        if (!tagsMap[ct.conversationId]) {
          tagsMap[ct.conversationId] = [];
        }
        tagsMap[ct.conversationId].push({
          id: ct.tagId,
          name: ct.name,
          color: ct.color,
        });
      }

      if (Number(activePolicyCount?.count || 0) > 0) {
        const now = new Date();
        for (const s of slaRows) {
          const calculated = calculateSlaStatus(s, now);
          slaMap[s.conversationId] = {
            status: s.status,
            calculatedStatus: calculated.status,
            remainingMinutes: calculated.remainingMinutes,
            dueAt: calculated.dueAt,
            activeTarget: calculated.activeTarget,
            isBreached: calculated.isBreached,
            pausedAt: s.pausedAt,
          };
        }
      }
    }

    const enriched = rows.map((conv) => {
      return {
        ...conv,
        customerName: conv.customerName || conv.customerEmail?.split("@")[0] || "Unknown Customer",
        customerEmail: conv.customerEmail || "",
        tags: tagsMap[conv.id] || [],
        sla: slaMap[conv.id] || null,
      };
    });

    return NextResponse.json({
      conversations: enriched,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load conversations.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);
    const body = await request.json();

    const mailboxId = String(body.mailboxId || "").trim();
    const toEmail = String(body.toEmail || "")
      .trim()
      .toLowerCase();
    const customerNameInput = String(body.customerName || "").trim();
    const subject = String(body.subject || "").trim();
    const rawBodyHtml = String(body.bodyHtml || "").trim();
    const bodyHtml = sanitizeEmailHtml(rawBodyHtml);
    const bodyText = String(
      body.bodyText || bodyHtml.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")
    ).trim();
    const statusApplied = ["open", "pending", "closed"].includes(body.statusApplied)
      ? body.statusApplied
      : "open";
    const ccEmails: string[] = Array.isArray(body.ccEmails)
      ? body.ccEmails.map((e: unknown) => String(e || "").trim()).filter(Boolean)
      : [];
    const bccEmails: string[] = Array.isArray(body.bccEmails)
      ? body.bccEmails.map((e: unknown) => String(e || "").trim()).filter(Boolean)
      : [];

    if (!mailboxId || !toEmail || !subject || (!bodyHtml && !bodyText)) {
      return NextResponse.json(
        { error: "Mailbox, recipient email, subject, and message body are required." },
        { status: 400 }
      );
    }

    const canReply = await canUserAccessMailbox(
      session.userId,
      orgId,
      mailboxId,
      "reply"
    );
    if (!canReply) {
      return NextResponse.json(
        { error: "Forbidden: insufficient permissions for this mailbox." },
        { status: 403 }
      );
    }

    const [mailbox] = await db
      .select()
      .from(mailboxes)
      .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.organizationId, orgId)))
      .limit(1);

    if (!mailbox) {
      return NextResponse.json(
        { error: "Mailbox not found." },
        { status: 404 }
      );
    }

    const [agent] = await db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1);

    const fromName =
      mailbox.fromNameMode === "agent" && agent?.name
        ? `${agent.name} (${mailbox.name})`
        : mailbox.name;

    // Resolve or create customer (checking both primaryEmail and customer_emails)
    let [customer] = await db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.organizationId, orgId),
          eq(customers.primaryEmail, toEmail)
        )
      )
      .limit(1);

    if (!customer) {
      const [linked] = await db
        .select({ customer: customers })
        .from(customerEmails)
        .innerJoin(customers, eq(customerEmails.customerId, customers.id))
        .where(
          and(
            eq(customerEmails.organizationId, orgId),
            eq(customerEmails.email, toEmail)
          )
        )
        .limit(1);
      if (linked?.customer) {
        customer = linked.customer;
      }
    }

    const now = new Date();
    if (!customer) {
      const fullName = customerNameInput || toEmail.split("@")[0];
      const parts = fullName.split(/\s+/);
      const [createdCust] = await db
        .insert(customers)
        .values({
          organizationId: orgId,
          fullName,
          firstName: parts[0] || "",
          lastName: parts.slice(1).join(" ") || "",
          primaryEmail: toEmail,
          firstContactAt: now,
          lastContactAt: now,
          totalConversationsCount: 1,
          openConversationsCount: statusApplied === "closed" ? 0 : 1,
          closedConversationsCount: statusApplied === "closed" ? 1 : 0,
        })
        .returning();

      await db
        .insert(customerEmails)
        .values({
          organizationId: orgId,
          customerId: createdCust.id,
          email: toEmail,
          isPrimary: true,
          isVerified: true,
        })
        .onConflictDoNothing();

      customer = createdCust;
    }

    const created = await withTransaction(async (tx) => {
      const ticketNumber = await nextConversationNumber(tx, orgId);
      const [newConv] = await tx
        .insert(conversations)
        .values({
          organizationId: orgId,
          number: ticketNumber,
          mailboxId: mailbox.id,
          customerId: customer.id,
          customerEmail: toEmail,
          ccEmails,
          bccEmails,
          assignedUserId: session.userId,
          status: statusApplied,
          state: "published",
          priority: "normal",
          subject,
          preview: bodyText.slice(0, 220),
          threadsCount: 1,
          isReadByAgent: true,
          sourceType: "email",
          sourceVia: "user",
          createdByUserId: session.userId,
          firstReplyAt: now,
          lastReplyAt: now,
          lastReplyFrom: "user",
          lastAgentReplyAt: now,
          closedAt: statusApplied === "closed" ? now : null,
          closedByUserId: statusApplied === "closed" ? session.userId : null,
        })
        .returning();

      const rawScheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : null;
      const isScheduled = Boolean(
        rawScheduledAt &&
        !isNaN(rawScheduledAt.getTime()) &&
        rawScheduledAt.getTime() > Date.now() + 5000
      );
      const sendStatus = isScheduled ? "scheduled" : "queued_undo";
      const scheduledAt = isScheduled ? rawScheduledAt : null;

      const [newMsg] = await tx
        .insert(messages)
        .values({
          organizationId: orgId,
          conversationId: newConv.id,
          mailboxId: mailbox.id,
          type: "agent_reply",
          state: "pending_send",
          sendStatus,
          scheduledAt,
          senderUserId: session.userId,
          fromEmail: mailbox.email,
          fromName,
          toEmails: [toEmail],
          ccEmails,
          bccEmails,
          bodyHtml,
          bodyText,
          isFirst: true,
        })
        .returning();

      return { newConv, newMsg, isScheduled, scheduledAt };
    });

    const rawScheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : null;
    const isScheduled = Boolean(
      rawScheduledAt &&
      !isNaN(rawScheduledAt.getTime()) &&
      rawScheduledAt.getTime() > Date.now() + 5000
    );
    const delaySeconds = isScheduled
      ? Math.max(15, Math.floor((rawScheduledAt!.getTime() - Date.now()) / 1000))
      : 15;

    const appOrigin = resolvePublicOrigin(request);

    const jobId = await enqueueTenantJob(
      QUEUE_NAMES.EMAIL_OUTBOUND,
      {
        organizationId: orgId,
        messageId: created.newMsg.id,
        conversationId: created.newConv.id,
        mailboxId: mailbox.id,
        appOrigin,
      },
      {
        startAfter: delaySeconds,
        expireInSeconds: Math.max(300, delaySeconds + 300),
      }
    );

    if (jobId) {
      await db
        .update(messages)
        .set({ scheduledJobId: jobId })
        .where(eq(messages.id, created.newMsg.id));
    }

    if (delaySeconds <= 86400) {
      scheduleInProcessOutboundDispatch(
        {
          organizationId: orgId,
          messageId: created.newMsg.id,
          conversationId: created.newConv.id,
          mailboxId: mailbox.id,
          appOrigin,
        },
        (delaySeconds + 1) * 1000
      );
    }

    await emitDomainEvent(db, {
      organizationId: orgId,
      eventType: "conversation.created",
      conversationId: created.newConv.id,
      mailboxId: mailbox.id,
      actorType: "user",
      actorId: session.userId,
      payload: {
        conversationId: created.newConv.id,
        conversationNumber: created.newConv.number,
      },
    });

    return NextResponse.json({
      ok: true,
      conversation: created.newConv,
      conversationId: created.newConv.id,
      messageId: created.newMsg.id,
      undoWindowSeconds: isScheduled ? delaySeconds : 15,
      isScheduled,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create outbound conversation.",
      },
      { status: 500 }
    );
  }
}


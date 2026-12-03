import { and, eq, like, or, sql } from "drizzle-orm";
import { db as publicDb, getTenantDb, type DbClient } from "@/db";
import {
  attachments,
  businessHolidays,
  businessHourIntervals,
  businessHours,
  conversations,
  customerEmails,
  customers,
  mailboxConnections,
  mailboxes,
  messages,
  organizationMemberships,
  organizations,
  processedGmailEvents,
  users,
} from "@/db/schema";
import { ParsedEmailAddress, ParsedEmailMessage, parseEmailAddress } from "./parser";
import { getAttachmentData } from "./client";
import { buildStorageKey, getStorageAdapter } from "@/lib/storage/adapter";
import { emitDomainEvent } from "@/lib/events/outbox";
import { sendViaMailboxProvider } from "@/lib/mailbox/router";
import { buildRfc5322Mime } from "@/workers/email-outbound";
import { processNotificationDispatchJob } from "@/workers/notifications";
import {
  assignSlaPolicyToConversation,
  recordFirstResponseMet,
  recordNextResponseRequired,
} from "@/lib/sla/lifecycle";

export interface IngestionResult {
  conversationId: string;
  messageId: string;
  isNewConversation: boolean;
  conversationNumber: number;
}

/**
 * Smart Agent Forwarding (@fwd) parser:
 * Detects when an agent forwards a customer email into the mailbox (or uses the
 * @fwd command at the top of the message) and extracts the original customer's
 * name and email address so the ticket is created for the customer rather than the agent.
 */
function extractForwardedCustomer(
  parsed: ParsedEmailMessage,
  agentEmail: string,
  mailboxEmail: string
): { customerFrom: ParsedEmailAddress; treatAsCustomerMessage: boolean } | null {
  const rawText = parsed.bodyText || "";
  const isFwdSubject = /^(fwd|fw):\s*/i.test(parsed.subject || "");
  const hasFwdCommand = /^\s*@fwd\b/i.test(rawText);

  if (!isFwdSubject && !hasFwdCommand) {
    return null;
  }

  // 1. Check explicit @fwd command: e.g. "@fwd jane@customer.com"
  const explicitCmdMatch = rawText.match(/^\s*@fwd(?:\s+([^\r\n]+))?/i);
  if (explicitCmdMatch && explicitCmdMatch[1]) {
    const parsedCmdAddr = parseEmailAddress(explicitCmdMatch[1].trim());
    if (
      parsedCmdAddr.email &&
      parsedCmdAddr.email.includes("@") &&
      parsedCmdAddr.email !== agentEmail.toLowerCase() &&
      parsedCmdAddr.email !== mailboxEmail.toLowerCase()
    ) {
      return {
        customerFrom: parsedCmdAddr,
        treatAsCustomerMessage: true,
      };
    }
  }

  // 2. Parse forwarded block "From: Customer Name <customer@domain.com>"
  const fromMatches = Array.from(
    rawText.matchAll(/(?:^|\n)\s*From:\s*([^\r\n]+)/gi)
  );
  for (const m of fromMatches) {
    const candidate = parseEmailAddress(m[1].trim());
    if (
      candidate.email &&
      candidate.email.includes("@") &&
      candidate.email !== agentEmail.toLowerCase() &&
      candidate.email !== mailboxEmail.toLowerCase()
    ) {
      return {
        customerFrom: candidate,
        treatAsCustomerMessage: hasFwdCommand,
      };
    }
  }

  return null;
}

/**
 * RFC 3834 Auto-Reply Loop Protection check:
 * Prevents infinite email loops with bounces, mailing lists, or other auto-responders.
 */
function shouldSuppressAutoReply(
  parsed: ParsedEmailMessage,
  customerEmail: string,
  mailboxEmail: string
): boolean {
  const emailLower = customerEmail.trim().toLowerCase();
  if (
    emailLower === mailboxEmail.trim().toLowerCase() ||
    /(^|[-_.])(no-?reply|donotreply|mailer-daemon|postmaster|bounce|auto-?confirm)@/i.test(
      emailLower
    )
  ) {
    return true;
  }

  const headers = parsed.rawHeaders || {};
  const autoSubmitted = (headers["auto-submitted"] || "").toLowerCase().trim();
  if (autoSubmitted && autoSubmitted !== "no") {
    return true;
  }

  const precedence = (headers["precedence"] || "").toLowerCase();
  if (
    precedence.includes("bulk") ||
    precedence.includes("list") ||
    precedence.includes("junk") ||
    precedence.includes("auto_reply")
  ) {
    return true;
  }

  if (headers["x-auto-response-suppress"] || headers["x-loop"]) {
    return true;
  }

  return false;
}

/**
 * Checks whether a timestamp falls outside the configured Business Hours schedule
 * (including holiday exclusions and timezone-aware working intervals).
 */
async function isOutsideBusinessHours(
  businessHoursId: string,
  date: Date,
  db: DbClient
): Promise<boolean> {
  const [bh] = await db
    .select()
    .from(businessHours)
    .where(eq(businessHours.id, businessHoursId))
    .limit(1);

  if (!bh || bh.is24x7) {
    return false;
  }

  const tz = bh.timezone || "UTC";
  let zonedDateStr = "";
  let zonedMonthDay = "";
  let zonedTimeStr = "";
  let dayOfWeek = date.getUTCDay();

  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);

    const getPart = (type: string) =>
      parts.find((p) => p.type === type)?.value || "";
    const yyyy = getPart("year");
    const mm = getPart("month");
    const dd = getPart("day");
    const hh = getPart("hour") === "24" ? "00" : getPart("hour");
    const min = getPart("minute");
    const wk = getPart("weekday");

    zonedDateStr = `${yyyy}-${mm}-${dd}`;
    zonedMonthDay = `-${mm}-${dd}`;
    zonedTimeStr = `${hh}:${min}`;

    const wkMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    if (wk in wkMap) {
      dayOfWeek = wkMap[wk];
    }
  } catch {
    zonedDateStr = date.toISOString().slice(0, 10);
    zonedMonthDay = zonedDateStr.slice(4);
    zonedTimeStr = date.toISOString().slice(11, 16);
    dayOfWeek = date.getUTCDay();
  }

  // 1. Check holiday exclusions
  const holidays = await db
    .select()
    .from(businessHolidays)
    .where(eq(businessHolidays.businessHoursId, businessHoursId));

  for (const h of holidays) {
    if (h.holidayDate === zonedDateStr) {
      return true;
    }
    if (h.isRecurringAnnually && h.holidayDate.endsWith(zonedMonthDay)) {
      return true;
    }
  }

  // 2. Check working intervals for dayOfWeek
  const intervals = await db
    .select()
    .from(businessHourIntervals)
    .where(
      and(
        eq(businessHourIntervals.businessHoursId, businessHoursId),
        eq(businessHourIntervals.dayOfWeek, dayOfWeek)
      )
    );

  const workingIntervals = intervals.filter((i) => i.isWorkingDay);
  if (workingIntervals.length === 0) {
    return true;
  }

  const isWithinAnyInterval = workingIntervals.some(
    (interval) =>
      zonedTimeStr >= interval.startTime && zonedTimeStr <= interval.endTime
  );

  return !isWithinAnyInterval;
}

/**
 * Ingests a parsed email message into PostgreSQL:
 * 1. Resolves / creates customer (with Smart @fwd Agent Forwarding detection)
 * 2. Resolves / creates conversation thread (Gmail threadId, RFC References, Outlook Thread-Index)
 * 3. Detects agent vs customer reply
 * 4. Downloads & saves attachments to private storage and rewrites inline cid: URLs
 * 5. Creates message record & records processed_gmail_events idempotency entry
 * 6. Evaluates mailbox auto-reply with RFC 3834 loop protection & business hours check
 * 7. Emits domain event to transactional outbox for real-time SSE updates
 */
export async function ingestParsedEmail(
  mailboxId: string,
  parsed: ParsedEmailMessage,
  explicitOrganizationId?: string
): Promise<IngestionResult> {
  // 1. Resolve tenant DB & fetch mailbox details
  let db: DbClient;
  let mailbox: typeof mailboxes.$inferSelect | undefined;

  if (explicitOrganizationId) {
    db = getTenantDb(explicitOrganizationId);
    const [found] = await db
      .select()
      .from(mailboxes)
      .where(eq(mailboxes.id, mailboxId))
      .limit(1);
    mailbox = found;
  } else {
    db = publicDb;
    const orgs = await publicDb
      .select({ id: organizations.id })
      .from(organizations);
    for (const org of orgs) {
      try {
        const candidateDb = getTenantDb(org.id);
        const [found] = await candidateDb
          .select()
          .from(mailboxes)
          .where(eq(mailboxes.id, mailboxId))
          .limit(1);
        if (found) {
          db = candidateDb;
          mailbox = found;
          break;
        }
      } catch {
        // Skip unprovisioned tenant schema
      }
    }
  }

  if (!mailbox) {
    throw new Error(`[ingestion] Mailbox not found: ${mailboxId}`);
  }

  const organizationId = mailbox.organizationId;

  // 2. Check if message has already been ingested (deduplication across messages + processed_gmail_events)
  if (parsed.gmailMessageId) {
    const [existingMsg] = await db
      .select({ id: messages.id, conversationId: messages.conversationId })
      .from(messages)
      .where(
        and(
          eq(messages.mailboxId, mailboxId),
          eq(messages.gmailMessageId, parsed.gmailMessageId)
        )
      )
      .limit(1);

    if (existingMsg) {
      const [conv] = await db
        .select({ number: conversations.number })
        .from(conversations)
        .where(eq(conversations.id, existingMsg.conversationId))
        .limit(1);

      return {
        conversationId: existingMsg.conversationId,
        messageId: existingMsg.id,
        isNewConversation: false,
        conversationNumber: conv?.number || 0,
      };
    }
  }

  // 2b. Notification Loop Suppression Guard:
  // Only suppress if the email is sent directly from one of our own connected mailboxes
  // AND matches an automated ticket notification pattern (to prevent infinite self-ticket loops).
  // All other emails (including no-reply, automated system alerts, ChatGPT, GitHub, etc.) are ingested.
  const fromEmail = (parsed.from?.email || "").trim().toLowerCase();
  const subject = (parsed.subject || "").trim();

  const orgMailboxes = await db
    .select({ email: mailboxes.email })
    .from(mailboxes)
    .where(eq(mailboxes.organizationId, organizationId));
  const orgMailboxEmails = new Set(
    orgMailboxes.map((m) => m.email.trim().toLowerCase())
  );

  const isFromConnectedMailbox = orgMailboxEmails.has(fromEmail);
  const rawHeaders = parsed.rawHeaders || {};
  const isTaggedSystemEmail = Boolean(rawHeaders["x-helpdesk-system-email"]);
  const isInvitationEmail =
    isFromConnectedMailbox &&
    (/^You're invited to join .+ on HelpDesk$/i.test(subject) ||
      /\/invite\/inv_[a-f0-9]+/i.test(parsed.bodyText || parsed.bodyHtml || ""));
  const isTicketNotificationSubject =
    /\[.*?\]\s*New ticket\s*#\d+/i.test(subject) ||
    /^New ticket\s*#\d+:/i.test(subject) ||
    ((rawHeaders["auto-submitted"] || "").toLowerCase().trim() ===
      "auto-generated" &&
      /ticket\s*#\d+/i.test(subject));

  if (
    isTaggedSystemEmail ||
    isInvitationEmail ||
    (isFromConnectedMailbox && isTicketNotificationSubject)
  ) {
    console.warn(
      `[ingestion] Suppressed system/transactional email from connected mailbox "${parsed.from.email}" (Subject: "${subject}") for mailbox "${mailbox.name}"`
    );

    if (parsed.gmailMessageId) {
      await db
        .insert(processedGmailEvents)
        .values({
          organizationId,
          mailboxId,
          gmailMessageId: parsed.gmailMessageId,
          gmailThreadId: parsed.gmailThreadId,
          historyId: parsed.historyId,
          processedAt: new Date(),
        })
        .onConflictDoNothing();
    }

    return {
      conversationId: "",
      messageId: "",
      isNewConversation: false,
      conversationNumber: 0,
    };
  }

  // 3. Detect whether sender is an Agent in this organization
  const [agentUser] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
    })
    .from(users)
    .innerJoin(
      organizationMemberships,
      eq(organizationMemberships.userId, users.id)
    )
    .where(
      and(
        eq(organizationMemberships.organizationId, organizationId),
        eq(users.email, parsed.from.email.trim().toLowerCase())
      )
    )
    .limit(1);

  // Check Smart @fwd Agent Forwarding if sent by an agent
  const fwdCustomer = agentUser
    ? extractForwardedCustomer(parsed, agentUser.email, mailbox.email)
    : null;

  const effectiveCustomerFrom = fwdCustomer
    ? fwdCustomer.customerFrom
    : parsed.from;

  const isAgentReply = Boolean(agentUser) && !fwdCustomer?.treatAsCustomerMessage;
  const messageType = isAgentReply ? "agent_reply" : "customer_reply";

  // 4. Resolve Customer (by primaryEmail OR secondary linked customer_emails in current organization)
  const normalizedSenderEmail = effectiveCustomerFrom.email.trim().toLowerCase();
  let isNewCustomer = false;

  let [customer] = await db
    .select()
    .from(customers)
    .where(
      and(
        eq(customers.organizationId, organizationId),
        eq(customers.primaryEmail, normalizedSenderEmail)
      )
    )
    .limit(1);

  if (!customer) {
    const [linkedIdentity] = await db
      .select({ customer: customers })
      .from(customerEmails)
      .innerJoin(customers, eq(customerEmails.customerId, customers.id))
      .where(
        and(
          eq(customerEmails.organizationId, organizationId),
          eq(customerEmails.email, normalizedSenderEmail)
        )
      )
      .limit(1);

    if (linkedIdentity?.customer) {
      customer = linkedIdentity.customer;
    }
  }

  if (!customer) {
    isNewCustomer = true;
    const fullName =
      effectiveCustomerFrom.name || normalizedSenderEmail.split("@")[0];
    const nameParts = fullName.trim().split(/\s+/);
    const firstName = nameParts[0] || "";
    const lastName = nameParts.slice(1).join(" ") || "";

    try {
      const [newCustomer] = await db
        .insert(customers)
        .values({
          organizationId,
          fullName,
          firstName,
          lastName,
          primaryEmail: normalizedSenderEmail,
          firstContactAt: parsed.date,
          lastContactAt: parsed.date,
          totalConversationsCount: 1,
          openConversationsCount: 1,
        })
        .returning();

      await db
        .insert(customerEmails)
        .values({
          organizationId,
          customerId: newCustomer.id,
          email: normalizedSenderEmail,
          isPrimary: true,
          isVerified: true,
        })
        .onConflictDoNothing();

      customer = newCustomer;
    } catch (customerInsertErr) {
      const msg =
        customerInsertErr instanceof Error
          ? customerInsertErr.message
          : String(customerInsertErr);
      if (!/duplicate key|unique constraint/i.test(msg)) {
        throw customerInsertErr;
      }
      // Concurrent ingest created the customer — re-select and continue
      isNewCustomer = false;
      const [existingCustomer] = await db
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.organizationId, organizationId),
            eq(customers.primaryEmail, normalizedSenderEmail)
          )
        )
        .limit(1);
      if (!existingCustomer) throw customerInsertErr;
      customer = existingCustomer;
    }
  } else {
    // Update customer last contact timestamp (conversation counters are updated below when isNewConversation is determined)
    await db
      .update(customers)
      .set({
        lastContactAt: parsed.date,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, customer.id));
  }

  // 5. Thread Resolution: Check if conversation already exists
  let targetConversationId: string | null = null;
  let targetConversationNumber = 0;
  let existingConversationStatus: string | null = null;
  let existingConversationAssignedUserId: string | null = null;
  let isNewConversation = false;

  // Strategy 1: Match by (mailbox_id, gmail_thread_id)
  if (parsed.gmailThreadId) {
    const [matchedByThread] = await db
      .select({
        id: conversations.id,
        number: conversations.number,
        status: conversations.status,
        assignedUserId: conversations.assignedUserId,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.mailboxId, mailboxId),
          eq(conversations.gmailThreadId, parsed.gmailThreadId)
        )
      )
      .limit(1);

    if (matchedByThread) {
      targetConversationId = matchedByThread.id;
      targetConversationNumber = matchedByThread.number;
      existingConversationStatus = matchedByThread.status;
      existingConversationAssignedUserId = matchedByThread.assignedUserId;
    }
  }

  // Strategy 2: Match by In-Reply-To or References RFC Message-ID (both bare and angle-bracketed)
  if (!targetConversationId && (parsed.inReplyTo || parsed.references)) {
    const rawRfcTokens: string[] = [];
    if (parsed.inReplyTo) rawRfcTokens.push(parsed.inReplyTo.trim());
    if (parsed.references) {
      const bracketed = parsed.references.match(/<[^>]+>/g) || [];
      const whitespaceSplit = parsed.references.trim().split(/\s+/);
      rawRfcTokens.push(...bracketed, ...whitespaceSplit);
    }

    const rfcIdsSet = new Set<string>();
    for (const token of rawRfcTokens) {
      const cleaned = token.replace(/^<|>$/g, "").trim();
      if (cleaned) {
        rfcIdsSet.add(cleaned);
        rfcIdsSet.add(`<${cleaned}>`);
      }
    }
    const rfcIdsToCheck = Array.from(rfcIdsSet);

    if (rfcIdsToCheck.length > 0) {
      const [matchedByRfc] = await db
        .select({
          conversationId: messages.conversationId,
        })
        .from(messages)
        .where(
          and(
            eq(messages.organizationId, organizationId),
            or(...rfcIdsToCheck.map((rfc) => eq(messages.rfcMessageId, rfc)))
          )
        )
        .limit(1);

      if (matchedByRfc) {
        const [conv] = await db
          .select({
            id: conversations.id,
            number: conversations.number,
            status: conversations.status,
            assignedUserId: conversations.assignedUserId,
          })
          .from(conversations)
          .where(eq(conversations.id, matchedByRfc.conversationId))
          .limit(1);

        if (conv) {
          targetConversationId = conv.id;
          targetConversationNumber = conv.number;
          existingConversationStatus = conv.status;
          existingConversationAssignedUserId = conv.assignedUserId;
        }
      }
    }
  }

  // Strategy 3: Match by Microsoft Outlook Thread-Index (22-byte root header prefix or exact match)
  if (!targetConversationId && parsed.outlookThreadIndex) {
    const trimmedThreadIdx = parsed.outlookThreadIndex.trim();
    // 22 bytes in base64 is 29 characters before padding; matching the 29-char root prefix threads all child replies
    const rootPrefix =
      trimmedThreadIdx.length >= 29
        ? trimmedThreadIdx.slice(0, 29)
        : trimmedThreadIdx;

    const [matchedByOutlook] = await db
      .select({
        conversationId: messages.conversationId,
      })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          or(
            eq(messages.outlookThreadIndex, trimmedThreadIdx),
            like(messages.outlookThreadIndex, `${rootPrefix}%`)
          )
        )
      )
      .limit(1);

    if (matchedByOutlook) {
      const [conv] = await db
        .select({
          id: conversations.id,
          number: conversations.number,
          status: conversations.status,
          assignedUserId: conversations.assignedUserId,
        })
        .from(conversations)
        .where(eq(conversations.id, matchedByOutlook.conversationId))
        .limit(1);

      if (conv) {
        targetConversationId = conv.id;
        targetConversationNumber = conv.number;
        existingConversationStatus = conv.status;
        existingConversationAssignedUserId = conv.assignedUserId;
      }
    }
  }

  // 6. If no existing conversation found -> Create New Conversation
  if (!targetConversationId) {
    isNewConversation = true;

    // Increment customer conversation counters if customer already existed
    if (!isNewCustomer) {
      await db
        .update(customers)
        .set({
          totalConversationsCount: sql`${customers.totalConversationsCount} + 1`,
          openConversationsCount: sql`${customers.openConversationsCount} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(customers.id, customer.id));
    }

    // Atomically increment sequential ticket number (#1001, #1002...)
    const [orgUpdated] = await db
      .update(organizations)
      .set({
        lastConversationNumber: sql`${organizations.lastConversationNumber} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId))
      .returning({ nextNum: organizations.lastConversationNumber });

    targetConversationNumber = orgUpdated?.nextNum || 1001;

    const labelIds = parsed.labelIds || [];
    const isSpam = labelIds.includes("SPAM");
    const isTrash = labelIds.includes("TRASH");
    const isStarred = labelIds.includes("STARRED");
    const isUnread = labelIds.includes("UNREAD");

    try {
      const [newConv] = await db
        .insert(conversations)
        .values({
          organizationId,
          number: targetConversationNumber,
          mailboxId,
          customerId: customer.id,
          customerEmail: customer.primaryEmail,
          assignedTeamId: mailbox.defaultTeamId || null,
          status: isSpam ? "spam" : "open",
          state: isTrash ? "deleted" : "published",
          priority: "normal",
          isStarred,
          isReadByAgent: isAgentReply ? true : !isUnread,
          subject: parsed.subject || "(No Subject)",
          preview: parsed.bodySnippet || "",
          gmailThreadId: parsed.gmailThreadId,
          ccEmails: parsed.cc,
          bccEmails: parsed.bcc,
          threadsCount: 1,
          hasAttachments: parsed.attachments.length > 0,
          sourceType: "email",
          sourceVia: isAgentReply ? "user" : "customer",
          createdByUserId: isAgentReply ? agentUser.id : null,
          createdByCustomerId: isAgentReply ? null : customer.id,
          lastReplyAt: parsed.date,
          lastReplyFrom: isAgentReply ? "user" : "customer",
          lastCustomerReplyAt: isAgentReply ? null : parsed.date,
          lastAgentReplyAt: isAgentReply ? parsed.date : null,
          customerWaitingSince: isAgentReply || isSpam || isTrash ? null : parsed.date,
        })
        .returning();

      targetConversationId = newConv.id;

      try {
        await assignSlaPolicyToConversation(newConv.id, organizationId);
      } catch (slaErr) {
        console.warn(`[sla] Failed to assign SLA policy to conversation ${newConv.id}:`, slaErr);
      }
    } catch (convInsertErr) {
      const msg =
        convInsertErr instanceof Error
          ? convInsertErr.message
          : String(convInsertErr);
      if (
        !parsed.gmailThreadId ||
        !/duplicate key|unique constraint/i.test(msg)
      ) {
        throw convInsertErr;
      }
      const [matchedByThread] = await db
        .select({
          id: conversations.id,
          number: conversations.number,
          status: conversations.status,
          assignedUserId: conversations.assignedUserId,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.mailboxId, mailboxId),
            eq(conversations.gmailThreadId, parsed.gmailThreadId)
          )
        )
        .limit(1);
      if (!matchedByThread) throw convInsertErr;
      isNewConversation = false;
      targetConversationId = matchedByThread.id;
      targetConversationNumber = matchedByThread.number;
      existingConversationStatus = matchedByThread.status;
      existingConversationAssignedUserId = matchedByThread.assignedUserId;
    }
  } else {
    // Existing conversation -> Update stats and status
    const updateValues: Record<string, unknown> = {
      threadsCount: sql`${conversations.threadsCount} + 1`,
      lastReplyAt: parsed.date,
      lastReplyFrom: isAgentReply ? "user" : "customer",
      preview: parsed.bodySnippet || "",
      updatedAt: new Date(),
    };

    if (isAgentReply) {
      updateValues.lastAgentReplyAt = parsed.date;
      updateValues.customerWaitingSince = null;
      try {
        await recordFirstResponseMet(targetConversationId, organizationId, parsed.date);
      } catch (slaErr) {
        console.warn(`[sla] Failed to record first response met for ${targetConversationId}:`, slaErr);
      }
    } else {
      updateValues.lastCustomerReplyAt = parsed.date;
      updateValues.customerWaitingSince = parsed.date;
      try {
        await recordNextResponseRequired(targetConversationId, organizationId, parsed.date);
      } catch (slaErr) {
        console.warn(`[sla] Failed to record next response required for ${targetConversationId}:`, slaErr);
      }
      const incomingLabels = parsed.labelIds || [];
      if (!incomingLabels.includes("TRASH") && !incomingLabels.includes("SPAM")) {
        updateValues.isReadByAgent = false;
      }
      // Reopen closed/pending ticket on customer reply
      if (existingConversationStatus && existingConversationStatus !== "open") {
        updateValues.status = "open";
        updateValues.reopenedAt = new Date();
        updateValues.reopenedCount = sql`${conversations.reopenedCount} + 1`;
        if (existingConversationStatus === "closed") {
          await db
            .update(customers)
            .set({
              openConversationsCount: sql`${customers.openConversationsCount} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(customers.id, customer.id));
        }
      }
    }

    if (parsed.attachments.length > 0) {
      updateValues.hasAttachments = true;
    }

    await db
      .update(conversations)
      .set(updateValues)
      .where(eq(conversations.id, targetConversationId));
  }

  const normalizedRfcMsgId = parsed.rfcMessageId
    ? parsed.rfcMessageId.startsWith("<")
      ? parsed.rfcMessageId
      : `<${parsed.rfcMessageId}>`
    : undefined;

  // 7. Insert Message Record
  let createdMsg: typeof messages.$inferSelect;
  try {
    const [insertedMsg] = await db
      .insert(messages)
      .values({
        organizationId,
        conversationId: targetConversationId,
        mailboxId,
        type: messageType,
        state: "published",
        fromEmail: parsed.from.email,
        fromName: parsed.from.name,
        toEmails: parsed.to,
        ccEmails: parsed.cc,
        bccEmails: parsed.bcc,
        bodyHtml: parsed.bodyHtml,
        bodyText: parsed.bodyText,
        rawHeaders: parsed.rawHeaders,
        gmailMessageId: parsed.gmailMessageId,
        gmailThreadId: parsed.gmailThreadId,
        rfcMessageId: normalizedRfcMsgId,
        inReplyTo: parsed.inReplyTo,
        referencesHeader: parsed.references,
        outlookThreadIndex: parsed.outlookThreadIndex,
        outlookThreadTopic: parsed.outlookThreadTopic,
        hasAttachments: parsed.attachments.length > 0,
        isFirst: isNewConversation,
        senderUserId: isAgentReply ? agentUser.id : null,
        senderCustomerId: isAgentReply ? null : customer.id,
        createdAt: parsed.date,
        updatedAt: parsed.date,
      })
      .returning();
    createdMsg = insertedMsg;
  } catch (msgInsertErr) {
    const msg =
      msgInsertErr instanceof Error
        ? msgInsertErr.message
        : String(msgInsertErr);
    if (
      !parsed.gmailMessageId ||
      !/duplicate key|unique constraint/i.test(msg)
    ) {
      throw msgInsertErr;
    }
    const [existingMsg] = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.mailboxId, mailboxId),
          eq(messages.gmailMessageId, parsed.gmailMessageId)
        )
      )
      .limit(1);
    if (!existingMsg) throw msgInsertErr;
    const [conv] = await db
      .select({ number: conversations.number })
      .from(conversations)
      .where(eq(conversations.id, existingMsg.conversationId))
      .limit(1);
    return {
      conversationId: existingMsg.conversationId,
      messageId: existingMsg.id,
      isNewConversation: false,
      conversationNumber: conv?.number || 0,
    };
  }

  // 7b. Record in processed_gmail_events idempotency registry
  if (parsed.gmailMessageId) {
    await db
      .insert(processedGmailEvents)
      .values({
        organizationId,
        mailboxId,
        gmailMessageId: parsed.gmailMessageId,
        gmailThreadId: parsed.gmailThreadId || null,
        historyId: parsed.historyId || null,
      })
      .onConflictDoNothing();
  }

  // 8. Process Attachments & Rewrite Inline cid: Image References
  if (parsed.attachments.length > 0) {
    const storage = getStorageAdapter();
    let updatedBodyHtml = parsed.bodyHtml || "";
    let htmlModified = false;

    for (const att of parsed.attachments) {
      try {
        let buffer = att.dataBuffer;
        // If dataBuffer wasn't inlined in message payload, fetch it via Gmail API
        if (!buffer && att.attachmentId && parsed.gmailMessageId) {
          buffer = await getAttachmentData(
            mailboxId,
            parsed.gmailMessageId,
            att.attachmentId,
            organizationId
          );
        }

        if (buffer) {
          const storageKey = buildStorageKey(organizationId, att.filename);
          await storage.upload(storageKey, buffer);

          await db.insert(attachments).values({
            organizationId,
            conversationId: targetConversationId,
            messageId: createdMsg.id,
            fileName: att.filename,
            mimeType: att.mimeType,
            sizeBytes: att.size || buffer.length,
            storageKey,
            gmailAttachmentId: att.attachmentId,
            contentId: att.contentId,
            isInline: att.isInline,
            isPublic: false,
          });

          // Rewrite cid:<contentId> references in HTML body to signed download URL
          if (att.contentId && updatedBodyHtml) {
            const cleanCid = att.contentId.replace(/^<|>$/g, "").trim();
            if (cleanCid && updatedBodyHtml.includes(`cid:${cleanCid}`)) {
              const fullSignedUrl = storage.createSignedUrl(
                storageKey,
                86400 * 30
              );
              // Use relative path `/api/storage/download/...` so inline images work across any ngrok tunnel or domain
              const relativeSignedUrl = fullSignedUrl.includes("/api/storage/download/")
                ? fullSignedUrl.slice(fullSignedUrl.indexOf("/api/storage/download/"))
                : fullSignedUrl;
              updatedBodyHtml = updatedBodyHtml
                .split(`cid:${cleanCid}`)
                .join(relativeSignedUrl);
              htmlModified = true;
            }
          }
        }
      } catch (attErr) {
        console.error(
          `[ingestion] Failed to save attachment ${att.filename} for msg ${createdMsg.id}:`,
          attErr
        );
      }
    }

    if (htmlModified) {
      await db
        .update(messages)
        .set({ bodyHtml: updatedBodyHtml, updatedAt: new Date() })
        .where(eq(messages.id, createdMsg.id));
    }
  }

  // 8b. Evaluate Mailbox Auto-Reply (with RFC 3834 Loop Protection & Business Hours Check)
  const msgLabels = parsed.labelIds || [];
  if (
    isNewConversation &&
    !isAgentReply &&
    mailbox.autoReplyEnabled &&
    !msgLabels.includes("SPAM") &&
    !msgLabels.includes("TRASH") &&
    !shouldSuppressAutoReply(parsed, customer.primaryEmail, mailbox.email)
  ) {
    let shouldSendAutoReply = true;
    if (mailbox.autoReplyOnlyOutsideHours && mailbox.businessHoursId) {
      shouldSendAutoReply = await isOutsideBusinessHours(
        mailbox.businessHoursId,
        parsed.date,
        db
      );
    }

    if (shouldSendAutoReply) {
      const rawAutoSubject =
        mailbox.autoReplySubject ||
        `Re: ${parsed.subject || "(No Subject)"} [#{%ticket.number%}]`;
      const interpolatedAutoSubject = rawAutoSubject
        .replace(/\{%ticket\.number%\}/g, String(targetConversationNumber))
        .replace(/\{%ticket\.subject%\}/g, parsed.subject || "(No Subject)")
        .replace(/\{%mailbox\.name%\}/g, mailbox.name);

      const rawAutoHtml =
        mailbox.autoReplyBodyHtml ||
        `<p>Hi {%customer.first_name%},</p><p>Thanks for contacting <strong>{%mailbox.name%}</strong>! We have received your request (<strong>#{%ticket.number%}</strong>) regarding "{%ticket.subject%}" and a member of our team will get back to you shortly.</p>`;

      const interpolatedAutoHtml = rawAutoHtml
        .replace(
          /\{%customer\.first_name%\}/g,
          customer.firstName || customer.fullName.split(" ")[0] || "there"
        )
        .replace(
          /\{%customer\.name%\}/g,
          customer.fullName || customer.primaryEmail
        )
        .replace(/\{%customer\.email%\}/g, customer.primaryEmail)
        .replace(/\{%ticket\.number%\}/g, String(targetConversationNumber))
        .replace(/\{%ticket\.subject%\}/g, parsed.subject || "(No Subject)")
        .replace(/\{%mailbox\.name%\}/g, mailbox.name)
        .replace(/\{%mailbox\.email%\}/g, mailbox.email);

      const autoText = interpolatedAutoHtml
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim();

      const mailboxDomain = mailbox.email.split("@")[1] || "helpdesk.local";
      const autoRfcMsgId = `<hs-auto-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}@${mailboxDomain}>`;

      // Attempt live Gmail dispatch if mailbox has an active connection
      let sentGmailMsgId: string | null = null;
      const [conn] = await db
        .select()
        .from(mailboxConnections)
        .where(eq(mailboxConnections.mailboxId, mailboxId))
        .limit(1);

      if (conn && conn.status === "connected") {
        try {
          const rawMime = await buildRfc5322Mime({
            fromName: mailbox.name,
            fromEmail: mailbox.email,
            to: [customer.primaryEmail],
            subject: interpolatedAutoSubject,
            bodyText: autoText,
            bodyHtml: interpolatedAutoHtml,
            rfcMessageId: autoRfcMsgId,
            inReplyTo: normalizedRfcMsgId || null,
            references: normalizedRfcMsgId || null,
            extraHeaders: {
              "Auto-Submitted": "auto-replied",
              "X-Auto-Response-Suppress": "All",
            },
          });
          const sentRes = await sendViaMailboxProvider({
            mailboxId,
            organizationId,
            rawMime,
            threadId: parsed.gmailThreadId || null,
          });
          if (sentRes?.id && !sentRes.id.startsWith("ya29.")) {
            sentGmailMsgId = sentRes.id;
          }
        } catch (autoSendErr) {
          console.warn(
            `[ingestion] Auto-reply live send warning for mailbox ${mailbox.email}:`,
            autoSendErr
          );
        }
      }

      await db.insert(messages).values({
        organizationId,
        conversationId: targetConversationId,
        mailboxId,
        type: "agent_reply",
        state: "published",
        sendStatus: "sent",
        fromEmail: mailbox.email,
        fromName: `${mailbox.name} (Auto-Reply)`,
        toEmails: [customer.primaryEmail],
        bodyHtml: interpolatedAutoHtml,
        bodyText: autoText,
        gmailMessageId: sentGmailMsgId,
        gmailThreadId: parsed.gmailThreadId || null,
        rfcMessageId: autoRfcMsgId,
        inReplyTo: normalizedRfcMsgId || null,
        referencesHeader: normalizedRfcMsgId || null,
        rawHeaders: {
          "auto-submitted": "auto-replied",
          "x-auto-response-suppress": "All",
          subject: interpolatedAutoSubject,
        },
      });

      await db
        .update(conversations)
        .set({
          threadsCount: sql`${conversations.threadsCount} + 1`,
        })
        .where(eq(conversations.id, targetConversationId));
    }
  }

  // 9. Emit Domain Event to Transactional Outbox (Triggers realtime SSE push)
  const emittedEventType = isNewConversation
    ? "conversation.created"
    : isAgentReply
    ? "agent.replied"
    : "customer.replied";

  await emitDomainEvent(db, {
    organizationId,
    eventType: emittedEventType,
    conversationId: targetConversationId,
    mailboxId,
    actorType: isAgentReply ? "user" : "customer",
    actorId: isAgentReply ? agentUser.id : customer.id,
    payload: {
      conversationId: targetConversationId,
      conversationNumber: targetConversationNumber,
      messageId: createdMsg.id,
      subject: parsed.subject,
      customerEmail: customer.primaryEmail,
      customerName: customer.fullName,
      preview: parsed.bodySnippet,
      assignedUserId: existingConversationAssignedUserId,
      isNew: isNewConversation,
    },
  });

  // In-process notification dispatch fallback so notifications appear immediately even if standalone `npm run dev` is used
  if (
    emittedEventType === "customer.replied" ||
    emittedEventType === "conversation.created"
  ) {
    void processNotificationDispatchJob({
      organizationId,
      eventType: emittedEventType,
      conversationId: targetConversationId,
      conversationNumber: targetConversationNumber,
      mailboxId,
      subject: parsed.subject,
      customerEmail: customer.primaryEmail,
      customerName: customer.fullName,
      preview: parsed.bodySnippet,
      assignedUserId: existingConversationAssignedUserId,
    }).catch(() => {});
  }

  return {
    conversationId: targetConversationId,
    messageId: createdMsg.id,
    isNewConversation,
    conversationNumber: targetConversationNumber,
  };
}


import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { randomBytes } from "crypto";
import { getTenantDb } from "@/db";
import {
  agentSignatures,
  attachments,
  backgroundJobs,
  conversations,
  customers,
  emailTemplates,
  mailboxConnections,
  mailboxes,
  messages,
  organizationMemberships,
  organizations,
  roles,
  users,
} from "@/db/schema";
import {
  getCfEnv,
  getCfExecutionContext,
  runWithCloudflareContext,
} from "@/cloudflare/env";
import { sendViaMailboxProvider } from "@/lib/mailbox/router";
import { getStorageAdapter } from "@/lib/storage/adapter";
import { emitDomainEvent } from "@/lib/events/outbox";
import { recordAuditLog } from "@/lib/audit";
import {
  interpolateTemplateVariables,
  renderEmailTemplate,
} from "@/lib/templates/renderer";
import { createCsatSurvey, buildCsatEmailBlock } from "@/lib/csat/service";
import { getEffectiveAppOrigin } from "@/lib/public-origin";
import { TenantJobData } from "./boss";

export interface OutboundEmailJobPayload extends TenantJobData {
  messageId: string;
  conversationId: string;
  mailboxId: string;
  statusApplied?: string;
  appOrigin?: string;
}

/**
 * RFC 5322 References header length guard:
 * Keeps the header under maxLength (default 1500 chars) by preserving the first
 * Message-ID, the most recent Message-IDs, and the last Message-ID so long email
 * threads never exceed SMTP 998/1500 byte header limits.
 */
export function trimRfcReferencesHeader(refs: string, maxLength = 1500): string {
  const tokens = (refs.match(/<[^>]+>/g) || refs.trim().split(/\s+/))
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => (t.startsWith("<") ? t : `<${t}>`));

  const unique = Array.from(new Set(tokens));
  if (unique.length === 0) return "";
  const joined = unique.join(" ");
  if (joined.length <= maxLength || unique.length <= 2) {
    return joined;
  }

  const first = unique[0];
  const tail: string[] = [];
  let currentLen = first.length;

  for (let i = unique.length - 1; i >= 1; i--) {
    const candidate = unique[i];
    if (currentLen + 1 + candidate.length > maxLength) {
      break;
    }
    tail.unshift(candidate);
    currentLen += 1 + candidate.length;
  }

  return [first, ...tail].join(" ");
}

/**
 * Microsoft Outlook MS-OXOMSG Thread-Index extension:
 * Appends a 5-byte child timestamp/random delta block to the parent 22-byte (+5*N)
 * Thread-Index binary header so desktop Outlook clients thread the reply properly.
 */
export function extendOutlookThreadIndex(parentThreadIndexBase64: string): string {
  try {
    const parentBuf = Buffer.from(parentThreadIndexBase64.trim(), "base64");
    if (parentBuf.length < 22) {
      return parentThreadIndexBase64;
    }
    const childBlock = randomBytes(5);
    // Clear top bit to indicate standard delta block per MS-OXOMSG section 2.2.1.3
    childBlock[0] = childBlock[0] & 0x7f;
    return Buffer.concat([parentBuf, childBlock]).toString("base64");
  } catch {
    return parentThreadIndexBase64;
  }
}

/**
 * Builds an RFC 5322 formatted MIME message string ready for Gmail sendRawMessage.
 */
export async function buildRfc5322Mime(params: {
  fromName: string;
  fromEmail: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyText: string;
  bodyHtml: string;
  rfcMessageId?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
  outlookThreadIndex?: string | null;
  outlookThreadTopic?: string | null;
  extraHeaders?: Record<string, string>;
  attachmentsList?: Array<{
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    contentId?: string | null;
    isInline?: boolean;
  }>;
}): Promise<string> {
  const boundaryMixed = `mixed_${Date.now().toString(16)}_${Math.random().toString(16).slice(2)}`;
  const boundaryAlt = `alt_${Date.now().toString(16)}_${Math.random().toString(16).slice(2)}`;

  const headers: string[] = [
    `From: "${params.fromName.replace(/"/g, "")}" <${params.fromEmail}>`,
    `To: ${params.to.join(", ")}`,
  ];

  if (params.cc && params.cc.length > 0) {
    headers.push(`Cc: ${params.cc.join(", ")}`);
  }
  if (params.bcc && params.bcc.length > 0) {
    headers.push(`Bcc: ${params.bcc.join(", ")}`);
  }

  // UTF-8 encoded subject
  const subjectBase64 = Buffer.from(params.subject).toString("base64");
  headers.push(`Subject: =?UTF-8?B?${subjectBase64}?=`);

  // RFC 5322 Message-ID header
  if (params.rfcMessageId) {
    const formattedMsgId = params.rfcMessageId.startsWith("<")
      ? params.rfcMessageId
      : `<${params.rfcMessageId}>`;
    headers.push(`Message-ID: ${formattedMsgId}`);
  }

  // Threading headers
  if (params.inReplyTo) {
    const formattedInReplyTo = params.inReplyTo.startsWith("<")
      ? params.inReplyTo
      : `<${params.inReplyTo}>`;
    headers.push(`In-Reply-To: ${formattedInReplyTo}`);
  }
  if (params.references) {
    const trimmedRefs = trimRfcReferencesHeader(params.references, 1500);
    if (trimmedRefs) {
      headers.push(`References: ${trimmedRefs}`);
    }
  }
  if (params.outlookThreadIndex) {
    headers.push(`Thread-Index: ${params.outlookThreadIndex}`);
  }
  if (params.outlookThreadTopic) {
    headers.push(`Thread-Topic: ${params.outlookThreadTopic}`);
  }

  if (params.extraHeaders) {
    for (const [k, v] of Object.entries(params.extraHeaders)) {
      if (k && v) {
        headers.push(`${k}: ${v}`);
      }
    }
  }

  headers.push("MIME-Version: 1.0");

  const hasAttachments =
    params.attachmentsList && params.attachmentsList.length > 0;

  let body = "";

  if (hasAttachments) {
    headers.push(`Content-Type: multipart/mixed; boundary="${boundaryMixed}"`);
    body += `--${boundaryMixed}\r\n`;
    body += `Content-Type: multipart/alternative; boundary="${boundaryAlt}"\r\n\r\n`;
  } else {
    headers.push(
      `Content-Type: multipart/alternative; boundary="${boundaryAlt}"`
    );
  }

  // Plain Text Part
  body += `--${boundaryAlt}\r\n`;
  body += "Content-Type: text/plain; charset=UTF-8\r\n";
  body += "Content-Transfer-Encoding: base64\r\n\r\n";
  body += Buffer.from(params.bodyText || "").toString("base64") + "\r\n";

  // HTML Part
  body += `--${boundaryAlt}\r\n`;
  body += "Content-Type: text/html; charset=UTF-8\r\n";
  body += "Content-Transfer-Encoding: base64\r\n\r\n";
  body += Buffer.from(params.bodyHtml || "").toString("base64") + "\r\n";
  body += `--${boundaryAlt}--\r\n`;

  // Attachments
  if (hasAttachments && params.attachmentsList) {
    for (const att of params.attachmentsList) {
      body += `\r\n--${boundaryMixed}\r\n`;
      body += `Content-Type: ${att.mimeType}; name="${att.fileName}"\r\n`;
      if (att.isInline) {
        body += `Content-Disposition: inline; filename="${att.fileName}"\r\n`;
      } else {
        body += `Content-Disposition: attachment; filename="${att.fileName}"\r\n`;
      }
      if (att.contentId) {
        body += `Content-ID: <${att.contentId.replace(/^<|>$/g, "")}>\r\n`;
      }
      body += "Content-Transfer-Encoding: base64\r\n\r\n";
      body += att.buffer.toString("base64") + "\r\n";
    }
    body += `\r\n--${boundaryMixed}--\r\n`;
  }

  return headers.join("\r\n") + "\r\n\r\n" + body;
}

/**
 * Schedules a fallback dispatch after the 15s Undo Send window.
 * Registers short delays (<=30s) with Cloudflare `ctx.waitUntil()` so Workers
 * does not cancel the timer when the HTTP response returns, while atomic DB
 * claiming prevents double-sends alongside Cron/Send-Now.
 */
export function scheduleInProcessOutboundDispatch(
  data: OutboundEmailJobPayload,
  delayMs = 16000
): void {
  const cfEnv = getCfEnv();
  const cfCtx = getCfExecutionContext();

  const executeWithContext = () => {
    const work = () =>
      processOutboundEmailJob(data).catch((err) => {
        console.error(
          `[email-outbound] Delayed dispatch failed for message ${data.messageId}:`,
          err
        );
      });
    return cfEnv && Object.keys(cfEnv).length > 0
      ? runWithCloudflareContext(cfEnv, cfCtx, work)
      : work();
  };

  if (cfCtx?.waitUntil) {
    // Only hold short (<=30s) Undo windows inside ctx.waitUntil; longer scheduled emails run via Cron
    if (delayMs <= 30_000) {
      cfCtx.waitUntil(
        new Promise<void>((resolve) => {
          setTimeout(() => {
            void executeWithContext().finally(resolve);
          }, delayMs);
        })
      );
    }
    return;
  }

  setTimeout(() => {
    void executeWithContext();
  }, delayMs);
}

/**
 * Worker processor: dispatches outbound reply through Gmail API
 * after the 15-second "Undo Send" grace period has elapsed.
 */
export async function processOutboundEmailJob(
  data: OutboundEmailJobPayload
): Promise<{ sent: boolean; gmailMessageId?: string }> {
  const { messageId, conversationId, mailboxId, organizationId } = data || {};
  if (!messageId || !conversationId || !mailboxId || !organizationId) {
    console.warn(
      "[email-outbound] Skipping malformed/test outbound job missing required IDs:",
      data
    );
    return { sent: false };
  }

  const db = getTenantDb(organizationId);

  // 1. Fetch message details
  const [msg] = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.id, messageId),
        eq(messages.organizationId, organizationId)
      )
    )
    .limit(1);

  if (!msg) {
    console.warn(`[email-outbound] Message ${messageId} not found.`);
    return { sent: false };
  }

  // If the agent clicked "Undo Send", the state was transitioned to 'draft' or deleted
  if (msg.state !== "pending_send") {
    console.log(
      `[email-outbound] Message ${messageId} cancelled (state is '${msg.state}'). Skipping dispatch.`
    );
    return { sent: false };
  }

  // Atomic lock: claim message so pg-boss worker and in-process fallback never double-send
  const [claimed] = await db
    .update(messages)
    .set({ sendStatus: "sending", updatedAt: new Date() })
    .where(
      and(
        eq(messages.id, messageId),
        eq(messages.organizationId, organizationId),
        eq(messages.state, "pending_send"),
        inArray(messages.sendStatus, ["queued_undo", "scheduled", "queued", "failed"])
      )
    )
    .returning({ id: messages.id });

  if (!claimed) {
    console.log(
      `[email-outbound] Message ${messageId} already claimed or dispatched. Skipping.`
    );
    return { sent: false };
  }

  // 2. Fetch conversation and mailbox
  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);

  const [mailbox] = await db
    .select()
    .from(mailboxes)
    .where(eq(mailboxes.id, mailboxId))
    .limit(1);

  if (!conv || !mailbox) {
    throw new Error(`[email-outbound] Conversation or Mailbox not found.`);
  }

  // 3. Determine sender fromName & agent details + organization settings
  let senderName =
    mailbox.fromNameMode === "custom" && mailbox.fromNameCustom
      ? mailbox.fromNameCustom
      : mailbox.name;
  let agentName = "";
  let agentEmail = "";
  let agentJobTitle = "";
  let isAgentAdmin = false;

  const [orgRow] = await db
    .select({
      name: organizations.name,
      settings: organizations.settings,
    })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  const organizationName = orgRow?.name || "Support Team";
  const allowAgentPersonalSignatures = Boolean(
    orgRow?.settings?.allowAgentPersonalSignatures
  );

  if (msg.senderUserId) {
    const [[agent], [membership]] = await Promise.all([
      db
        .select({ name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, msg.senderUserId))
        .limit(1),
      db
        .select({
          jobTitle: organizationMemberships.jobTitle,
          roleSlug: roles.slug,
        })
        .from(organizationMemberships)
        .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            eq(organizationMemberships.userId, msg.senderUserId)
          )
        )
        .limit(1),
    ]);

    agentName = agent?.name || "";
    agentEmail = agent?.email || "";
    agentJobTitle = membership?.jobTitle || "";
    isAgentAdmin = membership?.roleSlug === "admin";
    if (agentName && mailbox.fromNameMode === "agent") {
      senderName = `${agentName} (${mailbox.name})`;
    }
  }

  // 4. Resolve threading headers from prior message in conversation if not explicitly stored
  let inReplyToHeader = msg.inReplyTo || null;
  let referencesHeader = msg.referencesHeader || null;
  let outlookThreadIndex = msg.outlookThreadIndex || null;
  let outlookThreadTopic = msg.outlookThreadTopic || null;

  const [priorMsg] = await db
    .select({
      rfcMessageId: messages.rfcMessageId,
      referencesHeader: messages.referencesHeader,
      outlookThreadIndex: messages.outlookThreadIndex,
      outlookThreadTopic: messages.outlookThreadTopic,
    })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conv.id),
        ne(messages.id, msg.id)
      )
    )
    .orderBy(desc(messages.createdAt))
    .limit(1);

  if (priorMsg) {
    if (!inReplyToHeader && priorMsg.rfcMessageId) {
      inReplyToHeader = priorMsg.rfcMessageId;
    }
    if (!referencesHeader) {
      const refParts = [
        priorMsg.referencesHeader,
        priorMsg.rfcMessageId,
      ].filter(Boolean);
      if (refParts.length > 0) {
        referencesHeader = trimRfcReferencesHeader(refParts.join(" "), 1500);
      }
    }
    if (!outlookThreadIndex && priorMsg.outlookThreadIndex) {
      outlookThreadIndex = extendOutlookThreadIndex(priorMsg.outlookThreadIndex);
    }
    if (!outlookThreadTopic && priorMsg.outlookThreadTopic) {
      outlookThreadTopic = priorMsg.outlookThreadTopic;
    }
  }

  // 5. Resolve Signature (agent_then_mailbox | mailbox_only | agent_only | none)
  let rawSignatureHtml = "";
  const sigPrecedence = mailbox.signaturePrecedence || "agent_then_mailbox";
  if (sigPrecedence !== "none") {
    let personalSigHtml = "";
    const canUsePersonalSig = isAgentAdmin || allowAgentPersonalSignatures;
    if (
      canUsePersonalSig &&
      msg.senderUserId &&
      (sigPrecedence === "agent_then_mailbox" || sigPrecedence === "agent_only")
    ) {
      const sigRows = await db
        .select()
        .from(agentSignatures)
        .where(
          and(
            eq(agentSignatures.organizationId, organizationId),
            eq(agentSignatures.userId, msg.senderUserId)
          )
        );
      const mailboxOverride = sigRows.find((s) => s.mailboxId === mailbox.id);
      const defaultSig = sigRows.find((s) => !s.mailboxId || s.isDefault);
      personalSigHtml = (
        mailboxOverride?.signatureHtml ||
        defaultSig?.signatureHtml ||
        ""
      ).trim();
    }

    if (personalSigHtml) {
      rawSignatureHtml = personalSigHtml;
    } else if (
      sigPrecedence === "agent_then_mailbox" ||
      sigPrecedence === "mailbox_only"
    ) {
      rawSignatureHtml = mailbox.signatureHtml || "";
    }
  }

  // 5b. Fetch customer details for variable & signature interpolation
  let customerFullName = conv.customerEmail || "Customer";
  let customerFirstName = "there";
  let customerCompany = "";
  if (conv.customerId) {
    const [cust] = await db
      .select({
        fullName: customers.fullName,
        firstName: customers.firstName,
        companyName: customers.companyName,
      })
      .from(customers)
      .where(eq(customers.id, conv.customerId))
      .limit(1);
    if (cust) {
      customerFullName = cust.fullName || customerFullName;
      customerFirstName =
        cust.firstName || cust.fullName.split(" ")[0] || "there";
      customerCompany = cust.companyName || "";
    }
  }

  const templateVars = {
    customerFirstName,
    customerFullName,
    customerEmail: conv.customerEmail || "",
    customerCompany,
    agentName: agentName || mailbox.name,
    agentEmail: agentEmail || mailbox.email,
    agentJobTitle: agentJobTitle || "Support Specialist",
    mailboxName: mailbox.name,
    mailboxEmail: mailbox.email,
    organizationName,
    conversationNumber: conv.number,
    conversationSubject: conv.subject || "",
  };

  const interpolatedSigHtml = interpolateTemplateVariables(
    rawSignatureHtml,
    templateVars
  );

  let finalBodyHtml = interpolateTemplateVariables(
    msg.bodyHtml || "",
    templateVars
  );

  // 5c. Resolve Branded Email Layout Template (custom | default | none)
  let activeTemplate: typeof emailTemplates.$inferSelect | null = null;
  const templateMode = mailbox.emailTemplateMode || "default";
  if (templateMode === "custom" && mailbox.emailTemplateId) {
    const [tpl] = await db
      .select()
      .from(emailTemplates)
      .where(
        and(
          eq(emailTemplates.id, mailbox.emailTemplateId),
          eq(emailTemplates.organizationId, organizationId),
          eq(emailTemplates.isActive, true)
        )
      )
      .limit(1);
    activeTemplate = tpl || null;
  } else if (templateMode === "default") {
    const [tpl] = await db
      .select()
      .from(emailTemplates)
      .where(
        and(
          eq(emailTemplates.organizationId, organizationId),
          eq(emailTemplates.isDefault, true),
          eq(emailTemplates.isActive, true)
        )
      )
      .limit(1);
    activeTemplate = tpl || null;
  }

  const sigToAppend =
    interpolatedSigHtml &&
    !finalBodyHtml.includes("data-hs-signature") &&
    !finalBodyHtml.includes(interpolatedSigHtml)
      ? interpolatedSigHtml
      : "";

  // 5d. Resolve CSAT Survey Rating Block ('in_signature' or 'on_close' when closing)
  const resolvedStatus =
    data.statusApplied ||
    conv.status ||
    mailbox.defaultReplyStatus ||
    "pending";
  const csatPlacement = mailbox.csatPlacement || "on_close";
  const shouldAttachCsat =
    Boolean(mailbox.csatEnabled) &&
    !conv.imported &&
    (csatPlacement === "in_signature" ||
      (csatPlacement === "on_close" && resolvedStatus === "closed"));

  let csatHtml = "";
  let csatText = "";
  if (shouldAttachCsat && !finalBodyHtml.includes("data-hs-csat")) {
    try {
      const survey = await createCsatSurvey({
        organizationId,
        conversationId: conv.id,
        mailboxId: mailbox.id,
        customerId: conv.customerId,
        assignedUserId: msg.senderUserId || conv.assignedUserId || null,
      });
      if (survey && !survey.respondedAt) {
        const block = buildCsatEmailBlock({
          baseUrl: data.appOrigin || getEffectiveAppOrigin(),
          token: survey.token,
          organizationId,
          mailboxName: mailbox.name,
          agentName: agentName || undefined,
        });
        csatHtml = block.html;
        csatText = block.text;
      }
    } catch (csatErr) {
      console.warn(
        `[email-outbound] Failed to attach CSAT survey block for #${conv.number}:`,
        csatErr
      );
    }
  }

  const bodyWithCsatHtml = csatHtml ? `${finalBodyHtml}${csatHtml}` : finalBodyHtml;

  if (activeTemplate) {
    finalBodyHtml = renderEmailTemplate({
      template: activeTemplate,
      bodyHtml: bodyWithCsatHtml,
      signatureHtml: sigToAppend,
      vars: templateVars,
    });
  } else if (sigToAppend) {
    finalBodyHtml = `${bodyWithCsatHtml}<div data-hs-signature="true" style="margin-top:16px;">${sigToAppend}</div>`;
  } else {
    finalBodyHtml = bodyWithCsatHtml;
  }

  const finalBodyText = `${msg.bodyText || ""}${csatText}`;

  // 6. Load attachments from storage
  const attRows = await db
    .select()
    .from(attachments)
    .where(eq(attachments.messageId, msg.id));

  const storage = getStorageAdapter();
  const attachmentsList: Array<{
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    contentId?: string | null;
    isInline?: boolean;
  }> = [];

  for (const att of attRows) {
    try {
      const buffer = await storage.getBuffer(att.storageKey);
      attachmentsList.push({
        fileName: att.fileName,
        mimeType: att.mimeType,
        buffer,
        contentId: att.contentId,
        isInline: Boolean(att.isInline),
      });
    } catch (attErr) {
      console.error(
        `[email-outbound] Failed to read attachment ${att.fileName}:`,
        attErr
      );
    }
  }

  // 7. Build RFC 5322 MIME email
  const toList = msg.toEmails && msg.toEmails.length > 0
    ? msg.toEmails
    : conv.customerEmail
    ? [conv.customerEmail]
    : [];

  if (toList.length === 0) {
    throw new Error(
      `[email-outbound] Cannot send email without recipient address.`
    );
  }

  const bccSet = new Set<string>(msg.bccEmails || []);
  if (mailbox.autoBcc && mailbox.autoBcc.trim()) {
    bccSet.add(mailbox.autoBcc.trim());
  }

  const subject = conv.subject || "(No Subject)";
  const subjectLine = subject.startsWith("Re:") ? subject : `Re: ${subject}`;
  const mailboxDomain = mailbox.email.split("@")[1] || "helpdesk.local";
  const generatedRfcMessageId =
    msg.rfcMessageId || `<hs-${msg.id}-${Date.now()}@${mailboxDomain}>`;

  const rawMime = await buildRfc5322Mime({
    fromName: senderName,
    fromEmail: mailbox.email,
    to: toList,
    cc: msg.ccEmails || [],
    bcc: Array.from(bccSet),
    subject: subjectLine,
    bodyText: finalBodyText,
    bodyHtml: finalBodyHtml,
    rfcMessageId: generatedRfcMessageId,
    inReplyTo: inReplyToHeader,
    references: referencesHeader,
    outlookThreadIndex,
    outlookThreadTopic,
    attachmentsList,
  });

  // 8. Dispatch via provider adapter (Gmail today; Outlook/Zoho/IMAP later)
  try {
    const sent = await sendViaMailboxProvider({
      mailboxId: mailbox.id,
      organizationId,
      rawMime,
      threadId: conv.gmailThreadId || undefined,
    });

    // 9. Update message status to published & sent
    await db
      .update(messages)
      .set({
        state: "published",
        sendStatus: "sent",
        bodyHtml: finalBodyHtml,
        rfcMessageId: generatedRfcMessageId,
        inReplyTo: inReplyToHeader,
        referencesHeader: referencesHeader,
        outlookThreadIndex: outlookThreadIndex,
        gmailMessageId: sent.id,
        gmailThreadId: sent.threadId || conv.gmailThreadId,
        updatedAt: new Date(),
      })
      .where(eq(messages.id, msg.id));

    // Mark D1 background_jobs entry completed so Cron does not revisit it
    if (msg.scheduledJobId) {
      await db
        .update(backgroundJobs)
        .set({
          status: "completed",
          completedAt: new Date(),
          lastError: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(backgroundJobs.id, msg.scheduledJobId),
            eq(backgroundJobs.status, "pending")
          )
        )
        .catch(() => {});
    }

    // Update conversation lastAgentReplyAt
    await db
      .update(conversations)
      .set({
        lastAgentReplyAt: new Date(),
        lastReplyAt: new Date(),
        lastReplyFrom: "user",
        customerWaitingSince: null,
        status: resolvedStatus,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conv.id));

    // 10. Record audit log
    await recordAuditLog({
      organizationId,
      actorUserId: msg.senderUserId,
      action: "conversation.reply_sent",
      entityType: "message",
      entityId: msg.id,
      metadata: {
        conversationId: conv.id,
        conversationNumber: conv.number,
        gmailMessageId: sent.id,
        recipient: toList[0],
        statusApplied: resolvedStatus,
      },
    });

    // 11. Emit domain event
    await emitDomainEvent(db, {
      organizationId,
      eventType: "agent.replied",
      conversationId: conv.id,
      mailboxId: mailbox.id,
      actorType: msg.senderUserId ? "user" : "workflow",
      actorId: msg.senderUserId,
      payload: {
        conversationId: conv.id,
        conversationNumber: conv.number,
        messageId: msg.id,
        gmailMessageId: sent.id,
        status: resolvedStatus,
      },
    });

    console.log(
      `⚡ [email-outbound] Successfully dispatched reply for #${conv.number} via ${mailbox.email} (Gmail ID: ${sent.id})`
    );

    return { sent: true, gmailMessageId: sent.id };
  } catch (err: unknown) {
    const errText = err instanceof Error ? err.message : String(err);
    console.error(
      `[email-outbound] Dispatch failed for message ${msg.id}:`,
      errText
    );

    await db
      .update(messages)
      .set({
        sendStatus: "failed",
        sendError: errText,
        updatedAt: new Date(),
      })
      .where(eq(messages.id, msg.id));

    throw err;
  }
}

/**
 * Sends a standalone CSAT rating survey email when a ticket is closed directly
 * (without writing a closing reply) and the mailbox has `csatPlacement === 'on_close'`.
 */
export async function sendStandaloneCsatEmail(params: {
  organizationId: string;
  conversationId: string;
  mailboxId: string;
  surveyToken: string;
  agentName?: string | null;
  appOrigin?: string;
}): Promise<{ sent: boolean; gmailMessageId?: string }> {
  const { organizationId, conversationId, mailboxId, surveyToken, agentName } =
    params;
  const db = getTenantDb(organizationId);

  const [[conv], [mailbox], [connectedConn], [priorMsg]] = await Promise.all([
    db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, organizationId)
        )
      )
      .limit(1),
    db
      .select()
      .from(mailboxes)
      .where(
        and(
          eq(mailboxes.id, mailboxId),
          eq(mailboxes.organizationId, organizationId)
        )
      )
      .limit(1),
    db
      .select({ id: mailboxConnections.id })
      .from(mailboxConnections)
      .where(
        and(
          eq(mailboxConnections.mailboxId, mailboxId),
          eq(mailboxConnections.status, "connected")
        )
      )
      .limit(1),
    db
      .select({
        rfcMessageId: messages.rfcMessageId,
        referencesHeader: messages.referencesHeader,
        outlookThreadIndex: messages.outlookThreadIndex,
        outlookThreadTopic: messages.outlookThreadTopic,
      })
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(1),
  ]);

  if (
    !conv ||
    !mailbox ||
    !connectedConn ||
    conv.imported ||
    !conv.customerEmail ||
    !mailbox.csatEnabled
  ) {
    return { sent: false };
  }

  const block = buildCsatEmailBlock({
    baseUrl: params.appOrigin || getEffectiveAppOrigin(),
    token: surveyToken,
    organizationId,
    mailboxName: mailbox.name,
    agentName: agentName || undefined,
  });

  const introHtml = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;color:#1e293b;">
  <p style="margin:0 0 12px 0;">Your support request (#${conv.number}) has been marked as closed. We&apos;d love to hear how we did!</p>
  ${block.html}
</div>`;

  const introText = `Your support request (#${conv.number}) has been marked as closed. We'd love to hear how we did!${block.text}`;

  const subject = conv.subject || "Your Support Request";
  const subjectLine = subject.startsWith("Re:") ? subject : `Re: ${subject}`;
  const mailboxDomain = mailbox.email.split("@")[1] || "helpdesk.local";
  const generatedRfcMessageId = `<hs-csat-${conv.id}-${Date.now()}@${mailboxDomain}>`;

  const inReplyToHeader = priorMsg?.rfcMessageId || null;
  const refParts = [
    priorMsg?.referencesHeader,
    priorMsg?.rfcMessageId,
  ].filter(Boolean);
  const referencesHeader =
    refParts.length > 0 ? trimRfcReferencesHeader(refParts.join(" "), 1500) : null;

  const senderName =
    mailbox.fromNameMode === "custom" && mailbox.fromNameCustom
      ? mailbox.fromNameCustom
      : agentName && mailbox.fromNameMode === "agent"
      ? `${agentName} (${mailbox.name})`
      : mailbox.name;

  try {
    const rawMime = await buildRfc5322Mime({
      fromName: senderName,
      fromEmail: mailbox.email,
      to: [conv.customerEmail],
      subject: subjectLine,
      bodyText: introText,
      bodyHtml: introHtml,
      rfcMessageId: generatedRfcMessageId,
      inReplyTo: inReplyToHeader,
      references: referencesHeader,
      outlookThreadIndex: priorMsg?.outlookThreadIndex
        ? extendOutlookThreadIndex(priorMsg.outlookThreadIndex)
        : null,
      outlookThreadTopic: priorMsg?.outlookThreadTopic || null,
    });

    const sent = await sendViaMailboxProvider({
      mailboxId: mailbox.id,
      organizationId,
      rawMime,
      threadId: conv.gmailThreadId || undefined,
    });

    await db.insert(messages).values({
      organizationId,
      conversationId: conv.id,
      mailboxId: mailbox.id,
      type: "line_item",
      state: "published",
      actionType: "csat_sent",
      bodyHtml: "Sent CSAT rating survey email to customer",
      bodyText: "Sent CSAT rating survey email to customer",
      isFirst: false,
      createdAt: new Date(),
    });

    return { sent: true, gmailMessageId: sent.id };
  } catch (err) {
    console.warn(
      `[csat] Failed to send standalone CSAT email for #${conv.number}:`,
      err
    );
    return { sent: false };
  }
}

import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { mailboxes } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserAccessMailbox } from "@/lib/permissions";
import { ParsedEmailMessage } from "@/lib/gmail/parser";
import { ingestParsedEmail } from "@/lib/gmail/ingestion";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.userId;
    const { id: mailboxId } = await context.params;
    const orgId = session.organizationId;
    const db = getTenantDb(orgId);

    const hasAccess = await canUserAccessMailbox(
      userId,
      orgId,
      mailboxId,
      "view"
    );

    if (!hasAccess) {
      return NextResponse.json(
        { error: "Forbidden: insufficient permissions for this mailbox." },
        { status: 403 }
      );
    }

    const [mailbox] = await db
      .select()
      .from(mailboxes)
      .where(eq(mailboxes.id, mailboxId))
      .limit(1);

    if (!mailbox) {
      return NextResponse.json(
        { error: "Mailbox not found." },
        { status: 404 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const customerEmail =
      String(body.customerEmail || "sarah.connor@cyberdyne.org").trim().toLowerCase();
    const customerName = String(body.customerName || "Sarah Connor").trim();
    const subject = String(
      body.subject || "Urgent question regarding cloud billing & SLA"
    ).trim();
    const content = String(
      body.bodyText ||
        "Hi Team,\n\nI was reviewing our invoice for this month and noticed an unexpected charge on our enterprise subscription. Could someone please clarify this for us?\n\nBest regards,\nSarah Connor"
    ).trim();

    const randomSuffix = randomBytes(4).toString("hex");
    const rfcMessageId = `<simulated-${Date.now()}.${randomSuffix}@cyberdyne.org>`;
    const gmailMessageId = `sim_msg_${Date.now()}_${randomSuffix}`;
    const gmailThreadId = body.gmailThreadId || `sim_thd_${Date.now()}_${randomSuffix}`;

    const parsed: ParsedEmailMessage = {
      gmailMessageId,
      gmailThreadId,
      historyId: String(Date.now()),
      internalDate: new Date(),
      subject,
      from: {
        name: customerName,
        email: customerEmail,
      },
      to: [mailbox.email],
      cc: body.cc || [],
      bcc: [],
      date: new Date(),
      rfcMessageId,
      inReplyTo: body.inReplyTo || undefined,
      references: body.references || undefined,
      bodyHtml: `<p>${content.replace(/\n/g, "<br/>")}</p>`,
      bodyText: content,
      bodySnippet: content.slice(0, 160),
      rawHeaders: {
        "message-id": rfcMessageId,
        from: `"${customerName}" <${customerEmail}>`,
        to: mailbox.email,
        subject,
        date: new Date().toUTCString(),
      },
      attachments: body.withAttachment
        ? [
            {
              filename: "invoice-sample.pdf",
              mimeType: "application/pdf",
              size: 1024,
              isInline: false,
              dataBuffer: Buffer.from("%PDF-1.4 simulated pdf invoice content"),
            },
          ]
        : [],
    };

    const ingestionResult = await ingestParsedEmail(mailboxId, parsed, orgId);

    return NextResponse.json({
      ok: true,
      simulated: true,
      mailboxEmail: mailbox.email,
      ...ingestionResult,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to simulate inbound email.",
      },
      { status: 500 }
    );
  }
}


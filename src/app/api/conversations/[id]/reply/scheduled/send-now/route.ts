import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { messages } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { resolvePublicOrigin } from "@/lib/public-origin";
import { processOutboundEmailJob } from "@/workers/email-outbound";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);
    const { id: conversationId } = await context.params;
    const body = await request.json();
    const messageId = String(body.messageId || "").trim();

    if (!messageId) {
      return NextResponse.json({ error: "messageId is required." }, { status: 400 });
    }

    const [msg] = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.conversationId, conversationId),
          eq(messages.organizationId, orgId)
        )
      )
      .limit(1);

    if (!msg) {
      return NextResponse.json({ error: "Message not found." }, { status: 404 });
    }

    if (msg.state === "published" && msg.sendStatus === "sent") {
      return NextResponse.json({ ok: true, sent: true, alreadySent: true });
    }

    if (
      msg.sendStatus !== "scheduled" &&
      msg.sendStatus !== "queued_undo" &&
      msg.sendStatus !== "failed"
    ) {
      return NextResponse.json(
        { error: `Message cannot be dispatched (current status: ${msg.sendStatus})` },
        { status: 400 }
      );
    }

    // Process dispatch immediately
    const res = await processOutboundEmailJob({
      organizationId: orgId,
      messageId: msg.id,
      conversationId: msg.conversationId,
      mailboxId: msg.mailboxId,
      appOrigin: resolvePublicOrigin(request),
    });

    return NextResponse.json({ ok: true, sent: res.sent });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to dispatch scheduled message." },
      { status: 500 }
    );
  }
}

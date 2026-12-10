import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  conversations,
  mailboxConnections,
  mailboxes,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserAccessMailbox, hasPermission } from "@/lib/permissions";
import {
  buildSyncedConversationConditions,
  getMailboxClearHistoryJob,
  isMailboxClearHistoryRunning,
  startBackgroundClearHistory,
} from "@/lib/mailbox/clear-history-runner";
import { isMailboxSyncRunningInProcess } from "@/workers/gmail-sync";
import { isOutlookSyncRunningInProcess } from "@/workers/outlook-sync";
import { isZohoSyncRunningInProcess } from "@/workers/zoho-sync";

function parseBeforeDate(raw: unknown): Date | null | "invalid" {
  if (raw == null || raw === "") return null;
  const str = String(raw).trim();
  if (!str) return null;
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) {
    return "invalid";
  }
  return parsed;
}

async function authorizeMailboxManage(
  userId: string,
  orgId: string,
  mailboxId: string,
  role?: string | null,
  roleSlug?: string | null
): Promise<boolean> {
  const isAdmin =
    role?.toLowerCase() === "administrator" || roleSlug === "admin";
  if (isAdmin) return true;
  if (await hasPermission(userId, orgId, "mailboxes.manage")) return true;
  return canUserAccessMailbox(userId, orgId, mailboxId, "manage");
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: mailboxId } = await context.params;
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const allowed = await authorizeMailboxManage(
      session.userId,
      orgId,
      mailboxId,
      session.role,
      session.roleSlug
    );
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: insufficient permissions for this mailbox." },
        { status: 403 }
      );
    }

    const beforeDateParam = parseBeforeDate(
      request.nextUrl.searchParams.get("beforeDate")
    );
    if (beforeDateParam === "invalid") {
      return NextResponse.json(
        { error: "Invalid beforeDate parameter." },
        { status: 400 }
      );
    }

    const db = getTenantDb(orgId);
    const [mailbox] = await db
      .select({ id: mailboxes.id })
      .from(mailboxes)
      .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.organizationId, orgId)))
      .limit(1);

    if (!mailbox) {
      return NextResponse.json(
        { error: "Mailbox not found." },
        { status: 404 }
      );
    }

    const conditions = buildSyncedConversationConditions(
      orgId,
      mailboxId,
      beforeDateParam
    );

    const [[targetRow], [hsRow], job] = await Promise.all([
      db
        .select({ count: sql<number>`COUNT(*)` })
        .from(conversations)
        .where(and(...conditions)),
      db
        .select({ count: sql<number>`COUNT(*)` })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            eq(conversations.mailboxId, mailboxId),
            eq(conversations.externalSource, "helpscout")
          )
        ),
      getMailboxClearHistoryJob(orgId, mailboxId, {
        nudgeIfPending: !beforeDateParam,
      }),
    ]);

    return NextResponse.json({
      ok: true,
      count: Number(targetRow?.count || 0),
      helpscoutPreservedCount: Number(hsRow?.count || 0),
      job,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to preview synced history count.",
      },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: mailboxId } = await context.params;
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgId = session.organizationId;
    const userId = session.userId;
    const allowed = await authorizeMailboxManage(
      userId,
      orgId,
      mailboxId,
      session.role,
      session.roleSlug
    );
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: insufficient permissions for this mailbox." },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const beforeDate = parseBeforeDate(body?.beforeDate);
    if (beforeDate === "invalid") {
      return NextResponse.json(
        { error: "Invalid beforeDate value." },
        { status: 400 }
      );
    }

    if (await isMailboxClearHistoryRunning(orgId, mailboxId)) {
      const existingJob = await getMailboxClearHistoryJob(orgId, mailboxId, {
        nudgeIfPending: true,
      });
      return NextResponse.json(
        {
          ok: true,
          alreadyRunning: true,
          job: existingJob,
        },
        { status: 202 }
      );
    }

    if (
      isMailboxSyncRunningInProcess(mailboxId) ||
      isOutlookSyncRunningInProcess(mailboxId) ||
      isZohoSyncRunningInProcess(mailboxId)
    ) {
      return NextResponse.json(
        {
          error:
            "A sync is currently running for this mailbox. Wait for it to finish before clearing history.",
        },
        { status: 409 }
      );
    }

    const db = getTenantDb(orgId);
    const [mailbox] = await db
      .select({
        id: mailboxes.id,
        name: mailboxes.name,
        email: mailboxes.email,
      })
      .from(mailboxes)
      .where(and(eq(mailboxes.id, mailboxId), eq(mailboxes.organizationId, orgId)))
      .limit(1);

    if (!mailbox) {
      return NextResponse.json(
        { error: "Mailbox not found." },
        { status: 404 }
      );
    }

    const [connection] = await db
      .select({
        provider: mailboxConnections.provider,
        status: mailboxConnections.status,
        providerAccountId: mailboxConnections.providerAccountId,
        googleEmail: mailboxConnections.googleEmail,
      })
      .from(mailboxConnections)
      .where(eq(mailboxConnections.mailboxId, mailboxId))
      .limit(1);

    const conditions = buildSyncedConversationConditions(
      orgId,
      mailboxId,
      beforeDate
    );
    const [countRow] = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(conversations)
      .where(and(...conditions));

    const estimatedTotal = Number(countRow?.count || 0);

    const job = await startBackgroundClearHistory({
      orgId,
      userId,
      mailboxId,
      mailboxName: mailbox.name,
      mailboxEmail: mailbox.email,
      beforeDate,
      estimatedTotal,
      connection: connection || null,
    });

    return NextResponse.json(
      {
        ok: true,
        started: true,
        job,
      },
      { status: 202 }
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to start clearing synced mailbox history.",
      },
      { status: 500 }
    );
  }
}

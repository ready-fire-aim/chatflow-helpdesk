import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { mailboxConnections, mailboxes } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserAccessMailbox } from "@/lib/permissions";
import { isMailboxClearHistoryRunning } from "@/lib/mailbox/clear-history-runner";
import { isGmailProvider } from "@/lib/mailbox/types";
import {
  isMailboxSyncRunningInProcess,
  processGmailSyncJob,
  startBackgroundGmailSync,
} from "@/workers/gmail-sync";
import {
  isOutlookSyncRunningInProcess,
  processOutlookSyncJob,
  startBackgroundOutlookSync,
} from "@/workers/outlook-sync";
import {
  isZohoSyncRunningInProcess,
  processZohoSyncJob,
  startBackgroundZohoSync,
} from "@/workers/zoho-sync";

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

    const [connection] = await db
      .select({
        provider: mailboxConnections.provider,
        status: mailboxConnections.status,
      })
      .from(mailboxConnections)
      .where(eq(mailboxConnections.mailboxId, mailboxId))
      .limit(1);

    if (!connection || connection.status === "pending_setup") {
      return NextResponse.json(
        {
          error:
            "Complete mailbox authorization first before running email sync.",
        },
        { status: 400 }
      );
    }

    if (await isMailboxClearHistoryRunning(orgId, mailboxId)) {
      return NextResponse.json(
        {
          error:
            "Synced history cleanup is currently running for this mailbox. Sync will resume once cleanup finishes.",
        },
        { status: 409 }
      );
    }

    const provider = connection?.provider || "gmail_oauth";

    const body = await request.json().catch(() => ({}));
    const requestedMode =
      body.mode ||
      request.nextUrl.searchParams.get("mode") ||
      "incremental";
    const syncMode =
      requestedMode === "full" ||
      requestedMode === "initial" ||
      requestedMode === "reconciliation"
        ? requestedMode
        : "incremental";

    if (provider === "outlook_oauth") {
      if (
        syncMode !== "incremental" ||
        isOutlookSyncRunningInProcess(mailboxId)
      ) {
        const { started } = startBackgroundOutlookSync({
          organizationId: orgId,
          mailboxId,
          mode: syncMode,
          source: "manual_sync_button",
        });

        return NextResponse.json(
          {
            ok: true,
            accepted: true,
            started,
            alreadyRunning: !started,
            mailboxId,
            mode: syncMode,
            provider,
            syncedMessagesCount: 0,
          },
          { status: 202 }
        );
      }

      const result = await processOutlookSyncJob({
        organizationId: orgId,
        mailboxId,
        mode: syncMode,
        source: "manual_sync_button",
      });

      return NextResponse.json({
        ok: true,
        mailboxId,
        provider,
        syncedMessagesCount: result.syncedMessagesCount,
        updatedEventsCount: result.updatedEventsCount,
      });
    }

    if (provider === "zoho_oauth") {
      if (
        syncMode !== "incremental" ||
        isZohoSyncRunningInProcess(mailboxId)
      ) {
        const { started } = startBackgroundZohoSync({
          organizationId: orgId,
          mailboxId,
          mode: syncMode,
          source: "manual_sync_button",
        });

        return NextResponse.json(
          {
            ok: true,
            accepted: true,
            started,
            alreadyRunning: !started,
            mailboxId,
            mode: syncMode,
            provider,
            syncedMessagesCount: 0,
          },
          { status: 202 }
        );
      }

      const result = await processZohoSyncJob({
        organizationId: orgId,
        mailboxId,
        mode: syncMode,
        source: "manual_sync_button",
      });

      return NextResponse.json({
        ok: true,
        mailboxId,
        provider,
        syncedMessagesCount: result.syncedMessagesCount,
        updatedEventsCount: result.updatedEventsCount,
      });
    }

    if (!isGmailProvider(provider)) {
      return NextResponse.json(
        {
          error: `Sync is not implemented yet for provider "${provider}".`,
        },
        { status: 501 }
      );
    }

    if (syncMode !== "incremental" || isMailboxSyncRunningInProcess(mailboxId)) {
      const { started } = startBackgroundGmailSync({
        organizationId: orgId,
        mailboxId,
        mode: syncMode,
        source: "manual_sync_button",
      });

      return NextResponse.json(
        {
          ok: true,
          accepted: true,
          started,
          alreadyRunning: !started,
          mailboxId,
          mode: syncMode,
          provider,
          syncedMessagesCount: 0,
        },
        { status: 202 }
      );
    }

    const result = await processGmailSyncJob({
      organizationId: orgId,
      mailboxId,
      mode: syncMode,
      source: "manual_sync_button",
    });

    return NextResponse.json({
      ok: true,
      mailboxId,
      provider,
      syncedMessagesCount: result.syncedMessagesCount,
      updatedEventsCount: result.updatedEventsCount,
    });
  } catch (err) {
    console.error("[mailbox-sync] Failed:", err);
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Mailbox sync failed",
      },
      { status: 500 }
    );
  }
}

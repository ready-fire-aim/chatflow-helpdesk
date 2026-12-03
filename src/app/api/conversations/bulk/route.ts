import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { conversations, messages } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserAccessMailbox, hasPermission } from "@/lib/permissions";
import { emitDomainEvent } from "@/lib/events/outbox";
import { recordAuditLog } from "@/lib/audit";
import {
  modifyGmailThreadLabels,
  trashGmailThread,
} from "@/lib/gmail/client";
import {
  moveOutlookConversationMessages,
  shouldWriteBackToGmail,
} from "@/lib/mailbox/gmail-writeback";
import { recordStatusChange } from "@/lib/sla/lifecycle";

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);
    const body = await request.json();
    const conversationIds: string[] = Array.isArray(body.conversationIds)
      ? body.conversationIds
      : [];
    const action: string = String(body.action || "").trim();
    const value: string | undefined = body.value;

    if (conversationIds.length === 0) {
      return NextResponse.json(
        { error: "No conversation IDs provided." },
        { status: 400 }
      );
    }

    const requiredRolePerm =
      action === "assign" ? "conversations.assign" : "conversations.reply";
    const requiredMailboxAction = action === "assign" ? "assign" : "reply";

    const hasRolePerm = await hasPermission(
      session.userId,
      orgId,
      requiredRolePerm
    );
    if (!hasRolePerm) {
      return NextResponse.json(
        { error: `Forbidden: ${requiredRolePerm} permission required.` },
        { status: 403 }
      );
    }

    const targetMailboxIdSet = new Set<string>();
    for (let i = 0; i < conversationIds.length; i += 80) {
      const chunk = conversationIds.slice(i, i + 80);
      const rows = await db
        .selectDistinct({ mailboxId: conversations.mailboxId })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            inArray(conversations.id, chunk)
          )
        );
      for (const r of rows) targetMailboxIdSet.add(r.mailboxId);
    }
    const targetMailboxRows = Array.from(targetMailboxIdSet).map((mailboxId) => ({
      mailboxId,
    }));

    for (const row of targetMailboxRows) {
      const allowed = await canUserAccessMailbox(
        session.userId,
        orgId,
        row.mailboxId,
        requiredMailboxAction
      );
      if (!allowed) {
        return NextResponse.json(
          { error: "Forbidden: insufficient mailbox permissions for one or more selected conversations." },
          { status: 403 }
        );
      }
    }

    const updateSet: Partial<typeof conversations.$inferInsert> = {
      updatedAt: new Date(),
    };

    let actionLabel = "";

    switch (action) {
      case "status":
        if (value && ["open", "pending", "closed", "spam"].includes(value)) {
          updateSet.status = value;
          actionLabel = `changed status to ${value}`;
          if (value === "closed") {
            updateSet.closedAt = new Date();
            updateSet.closedByUserId = session.userId;
          } else {
            updateSet.closedAt = null;
            updateSet.closedByUserId = null;
          }
        }
        break;
      case "assign":
        updateSet.assignedUserId = value || null;
        actionLabel = value ? "assigned to agent" : "unassigned";
        break;
      case "star":
        updateSet.isStarred = true;
        actionLabel = "starred";
        break;
      case "unstar":
        updateSet.isStarred = false;
        actionLabel = "unstarred";
        break;
      case "spam":
        updateSet.status = "spam";
        actionLabel = "marked as spam";
        break;
      case "delete":
        updateSet.state = "deleted";
        actionLabel = "moved to trash";
        break;
      default:
        return NextResponse.json(
          { error: `Unknown bulk action: ${action}` },
          { status: 400 }
        );
    }

    // Execute bulk update in Cloudflare D1 in safe 80-item chunks
    const updated: Array<{
      id: string;
      mailboxId: string;
      gmailThreadId: string | null;
    }> = [];
    for (let i = 0; i < conversationIds.length; i += 80) {
      const chunk = conversationIds.slice(i, i + 80);
      const batchUpdated = await db
        .update(conversations)
        .set(updateSet)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            inArray(conversations.id, chunk)
          )
        )
        .returning({
          id: conversations.id,
          mailboxId: conversations.mailboxId,
          gmailThreadId: conversations.gmailThreadId,
        });
      updated.push(...batchUpdated);
    }

    // Record SLA status change for updated conversations
    if (action === "status" && value) {
      const now = new Date();
      void Promise.all(
        updated.map((c) =>
          recordStatusChange(c.id, orgId, value, now).catch((err) =>
            console.warn(`[sla] Bulk status change SLA error for ${c.id}:`, err)
          )
        )
      );
    }

    // Two-way Gmail write-back for bulk Trash / Spam / Star (non-fatal if Gmail fails)
    const threadsToSync = updated.filter((c) => Boolean(c.gmailThreadId));
    if (
      threadsToSync.length > 0 &&
      (action === "delete" ||
        action === "spam" ||
        (action === "status" && value === "spam") ||
        action === "star" ||
        action === "unstar")
    ) {
      void (async () => {
        const gmailOkByMailbox = new Map<string, boolean>();
        for (const c of threadsToSync) {
          if (!c.gmailThreadId) continue;
          try {
            let ok = gmailOkByMailbox.get(c.mailboxId);
            if (ok === undefined) {
              ok = await shouldWriteBackToGmail(c.mailboxId, orgId);
              gmailOkByMailbox.set(c.mailboxId, ok);
            }
            if (!ok) {
              if (action === "delete") {
                await moveOutlookConversationMessages({
                  mailboxId: c.mailboxId,
                  organizationId: orgId,
                  conversationId: c.id,
                  destinationId: "deleteditems",
                });
              }
              continue;
            }

            if (action === "delete") {
              await trashGmailThread(c.mailboxId, c.gmailThreadId, orgId);
            } else if (action === "spam" || (action === "status" && value === "spam")) {
              await modifyGmailThreadLabels(
                c.mailboxId,
                c.gmailThreadId,
                ["SPAM"],
                ["INBOX"],
                orgId
              );
            } else if (action === "star") {
              await modifyGmailThreadLabels(
                c.mailboxId,
                c.gmailThreadId,
                ["STARRED"],
                [],
                orgId
              );
            } else if (action === "unstar") {
              await modifyGmailThreadLabels(
                c.mailboxId,
                c.gmailThreadId,
                [],
                ["STARRED"],
                orgId
              );
            }
          } catch (gmailErr) {
            console.warn(
              `[bulk-${action}] Gmail write-back warning for thread ${c.gmailThreadId}:`,
              gmailErr
            );
          }
          await new Promise((r) => setTimeout(r, 80));
        }
      })();
    }

    // Insert line_item audit rows for each updated conversation
    for (const c of updated) {
      await db.insert(messages).values({
        organizationId: orgId,
        conversationId: c.id,
        mailboxId: c.mailboxId,
        type: "line_item",
        actionType: `bulk_${action}`,
        actionData: { action, value, byUserId: session.userId },
        bodyText: `Bulk update: ${actionLabel}`,
        senderUserId: session.userId,
      });

      await emitDomainEvent(db, {
        organizationId: orgId,
        eventType: action === "assign" ? "assignee.changed" : "conversation.updated",
        conversationId: c.id,
        mailboxId: c.mailboxId,
        actorType: "user",
        actorId: session.userId,
        payload: {
          conversationId: c.id,
          bulkAction: action,
          value,
          assignedUserId: action === "assign" ? value || null : undefined,
          actorId: session.userId,
        },
      });
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: `conversation.bulk_${action}`,
      entityType: "conversation",
      entityId: null,
      metadata: { count: updated.length, conversationIds },
    });

    return NextResponse.json({
      ok: true,
      updatedCount: updated.length,
      action,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to perform bulk action.",
      },
      { status: 500 }
    );
  }
}


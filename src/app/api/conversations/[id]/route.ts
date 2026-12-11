import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  attachments,
  conversationDrafts,
  conversationFollowers,
  conversations,
  conversationSlaTracking,
  conversationTags,
  customers,
  mailboxes,
  messages,
  slaPolicies,
  tags,
  teams,
  users,
} from "@/db/schema";
import { calculateSlaStatus } from "@/lib/sla/calculator";
import { getServerSession } from "@/lib/auth-session";
import { canUserAccessMailbox, hasPermission } from "@/lib/permissions";
import { getStorageAdapter } from "@/lib/storage/adapter";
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
import { createCsatSurveyWithStatus } from "@/lib/csat/service";
import { sendStandaloneCsatEmail } from "@/workers/email-outbound";
import { resolvePublicOrigin } from "@/lib/public-origin";
import { getCfExecutionContext } from "@/cloudflare/env";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id: conversationId } = await context.params;
    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    // 1 & 4. Fetch conversation, messages, attachments, tags, SLA, drafts, and follow status in 1 parallel batch
    const [
      [conv],
      rawMessages,
      allAtts,
      convTags,
      activePolicyRows,
      slaRows,
      allDraftRows,
      followRows,
    ] = await Promise.all([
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
          customFields: conversations.customFields,
          imported: conversations.imported,
          threadsCount: conversations.threadsCount,
          hasAttachments: conversations.hasAttachments,
          isStarred: conversations.isStarred,
          isReadByAgent: conversations.isReadByAgent,
          lastReplyAt: conversations.lastReplyAt,
          lastReplyFrom: conversations.lastReplyFrom,
          customerWaitingSince: conversations.customerWaitingSince,
          createdAt: conversations.createdAt,
          updatedAt: conversations.updatedAt,
          // Customer details
          customerName: customers.fullName,
          customerAvatar: customers.avatarUrl,
          customerCompany: customers.companyName,
          customerTitle: customers.jobTitle,
          customerTotalConversations: customers.totalConversationsCount,
          // Mailbox details
          mailboxName: mailboxes.name,
          mailboxEmail: mailboxes.email,
          // Assigned agent details
          assignedUserName: users.name,
          assignedUserEmail: users.email,
        })
        .from(conversations)
        .leftJoin(customers, eq(conversations.customerId, customers.id))
        .leftJoin(mailboxes, eq(conversations.mailboxId, mailboxes.id))
        .leftJoin(users, eq(conversations.assignedUserId, users.id))
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.organizationId, orgId)
          )
        )
        .limit(1),

      db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          mailboxId: messages.mailboxId,
          type: messages.type,
          subtype: messages.subtype,
          state: messages.state,
          actionType: messages.actionType,
          actionData: messages.actionData,
          senderUserId: messages.senderUserId,
          senderCustomerId: messages.senderCustomerId,
          fromEmail: messages.fromEmail,
          fromName: messages.fromName,
          toEmails: messages.toEmails,
          ccEmails: messages.ccEmails,
          bccEmails: messages.bccEmails,
          bodyHtml: messages.bodyHtml,
          bodyText: messages.bodyText,
          hasAttachments: messages.hasAttachments,
          isFirst: messages.isFirst,
          sendStatus: messages.sendStatus,
          scheduledAt: messages.scheduledAt,
          scheduledJobId: messages.scheduledJobId,
          createdAt: messages.createdAt,
          // Sender user name if from agent
          senderUserName: users.name,
        })
        .from(messages)
        .leftJoin(users, eq(messages.senderUserId, users.id))
        .where(eq(messages.conversationId, conversationId))
        .orderBy(asc(messages.createdAt)),

      db
        .select()
        .from(attachments)
        .where(
          and(
            eq(attachments.organizationId, orgId),
            eq(attachments.conversationId, conversationId)
          )
        ),

      db
        .select({
          id: tags.id,
          name: tags.name,
          color: tags.color,
        })
        .from(conversationTags)
        .innerJoin(tags, eq(conversationTags.tagId, tags.id))
        .where(eq(conversationTags.conversationId, conversationId)),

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
            eq(conversationSlaTracking.conversationId, conversationId)
          )
        )
        .limit(1),

      db
        .select({
          id: conversationDrafts.id,
          organizationId: conversationDrafts.organizationId,
          conversationId: conversationDrafts.conversationId,
          userId: conversationDrafts.userId,
          draftType: conversationDrafts.draftType,
          toEmails: conversationDrafts.toEmails,
          ccEmails: conversationDrafts.ccEmails,
          bccEmails: conversationDrafts.bccEmails,
          bodyHtml: conversationDrafts.bodyHtml,
          attachmentIds: conversationDrafts.attachmentIds,
          version: conversationDrafts.version,
          createdAt: conversationDrafts.createdAt,
          updatedAt: conversationDrafts.updatedAt,
          userName: users.name,
          userEmail: users.email,
          userImage: users.image,
        })
        .from(conversationDrafts)
        .leftJoin(users, eq(conversationDrafts.userId, users.id))
        .where(
          and(
            eq(conversationDrafts.organizationId, orgId),
            eq(conversationDrafts.conversationId, conversationId)
          )
        ),

      db
        .select({ userId: conversationFollowers.userId })
        .from(conversationFollowers)
        .where(
          and(
            eq(conversationFollowers.organizationId, orgId),
            eq(conversationFollowers.conversationId, conversationId),
            eq(conversationFollowers.userId, session.userId)
          )
        )
        .limit(1),
    ]);

    if (!conv) {
      return NextResponse.json(
        { error: "Conversation not found." },
        { status: 404 }
      );
    }

    // 2. Mailbox permission check
    const hasAccess = await canUserAccessMailbox(
      session.userId,
      orgId,
      conv.mailboxId,
      "view"
    );
    if (!hasAccess) {
      return NextResponse.json(
        { error: "Forbidden: You do not have access to this mailbox." },
        { status: 403 }
      );
    }

    // 3. Mark conversation as read by the viewing agent (non-blocking fire-and-forget)
    if (!conv.isReadByAgent) {
      void db
        .update(conversations)
        .set({ isReadByAgent: true })
        .where(eq(conversations.id, conv.id))
        .catch((err) => {
          console.warn("[conv-read] Failed to update isReadByAgent:", err);
        });

      if (conv.gmailThreadId) {
        void shouldWriteBackToGmail(conv.mailboxId, orgId)
          .then((ok) => {
            if (!ok) return;
            return modifyGmailThreadLabels(
              conv.mailboxId,
              conv.gmailThreadId!,
              [],
              ["UNREAD"],
              orgId
            );
          })
          .catch((err) => {
            console.warn(
              "[conv-read] Failed to sync UNREAD label to Gmail:",
              err
            );
          });
      }
    }

    const cutoff24h = Date.now() - 24 * 60 * 60 * 1000;
    const myDraftRaw = allDraftRows.find((d) => d.userId === session.userId) || null;
    const draftRows = myDraftRaw
      ? [
          {
            id: myDraftRaw.id,
            organizationId: myDraftRaw.organizationId,
            conversationId: myDraftRaw.conversationId,
            userId: myDraftRaw.userId,
            draftType: myDraftRaw.draftType,
            toEmails: myDraftRaw.toEmails,
            ccEmails: myDraftRaw.ccEmails,
            bccEmails: myDraftRaw.bccEmails,
            bodyHtml: myDraftRaw.bodyHtml,
            attachmentIds: myDraftRaw.attachmentIds,
            version: myDraftRaw.version,
            createdAt: myDraftRaw.createdAt,
            updatedAt: myDraftRaw.updatedAt,
          },
        ]
      : [];
    const otherDraftRows = allDraftRows
      .filter(
        (d) =>
          d.userId !== session.userId &&
          d.updatedAt &&
          d.updatedAt.getTime() > cutoff24h
      )
      .map((d) => ({
        id: d.id,
        userId: d.userId,
        userName: d.userName,
        userEmail: d.userEmail,
        userImage: d.userImage,
        draftType: d.draftType,
        version: d.version,
        updatedAt: d.updatedAt,
      }));

    // 5. Sign attachment URLs (already fetched in parallel above)
    const attachmentsByMsgId: Record<
      string,
      Array<{
        id: string;
        fileName: string;
        mimeType: string;
        sizeBytes: number;
        signedUrl: string;
        isInline: boolean;
      }>
    > = {};

    if (allAtts.length > 0) {
      const storage = getStorageAdapter();
      for (const att of allAtts) {
        if (!att.messageId) continue;
        if (!attachmentsByMsgId[att.messageId]) {
          attachmentsByMsgId[att.messageId] = [];
        }
        const signedUrl = storage.createSignedUrl(att.storageKey, 86400); // 24hr signed URL
        attachmentsByMsgId[att.messageId].push({
          id: att.id,
          fileName: att.fileName,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
          signedUrl,
          isInline: att.isInline,
        });
      }
    }

    // 6. Assemble response
    const enrichedMessages = rawMessages.map((msg) => ({
      ...msg,
      fromName: msg.senderUserName || msg.fromName || "Unknown",
      attachments: attachmentsByMsgId[msg.id] || [],
    }));

    // 7. Compute SLA status (only if active SLA policies exist)
    let slaData = null;
    if (Number(activePolicyRows[0]?.count || 0) > 0 && slaRows[0]) {
      const slaRow = slaRows[0];
      const calculated = calculateSlaStatus(slaRow, new Date());
      slaData = {
        status: slaRow.status,
        calculatedStatus: calculated.status,
        remainingMinutes: calculated.remainingMinutes,
        dueAt: calculated.dueAt,
        activeTarget: calculated.activeTarget,
        isBreached: calculated.isBreached,
        pausedAt: slaRow.pausedAt,
      };
    }

    return NextResponse.json({
      conversation: {
        ...conv,
        customerName: conv.customerName || conv.customerEmail?.split("@")[0] || "Unknown Customer",
        customerEmail: conv.customerEmail || "",
        tags: convTags,
        sla: slaData,
        isReadByAgent: true,
      },
      messages: enrichedMessages,
      draft: draftRows[0] || null,
      activeOtherDrafts: otherDraftRows || [],
      isFollowing: followRows.length > 0,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load conversation details.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id: conversationId } = await context.params;
    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    const [conv] = await db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId)
        )
      )
      .limit(1);

    if (!conv) {
      return NextResponse.json(
        { error: "Conversation not found." },
        { status: 404 }
      );
    }

    const body = await request.json();
    const updateValues: Partial<typeof conversations.$inferInsert> = {
      updatedAt: new Date(),
    };

    let lineItemText: string | null = null;
    let actionType: string | null = null;

    // Status change
    if (body.status && ["open", "pending", "closed", "spam"].includes(body.status)) {
      updateValues.status = body.status;
      if (body.status === "closed") {
        updateValues.closedAt = new Date();
        updateValues.closedByUserId = session.userId;
        lineItemText = "closed this conversation";
        actionType = "status_changed";
      } else if (conv.status === "closed" && body.status === "open") {
        updateValues.reopenedAt = new Date();
        updateValues.closedAt = null;
        updateValues.closedByUserId = null;
        lineItemText = "reopened this conversation";
        actionType = "status_changed";
      } else {
        lineItemText = `changed status to ${body.status}`;
        actionType = "status_changed";
      }

      if (body.status !== conv.status) {
        try {
          await recordStatusChange(conv.id, orgId, body.status, new Date());
        } catch (slaErr) {
          console.warn(`[sla] Failed to record status change for ${conv.id}:`, slaErr);
        }

        if (body.status === "closed" && !conv.imported) {
          try {
            const [mb] = await db
              .select({
                csatEnabled: mailboxes.csatEnabled,
                csatPlacement: mailboxes.csatPlacement,
              })
              .from(mailboxes)
              .where(eq(mailboxes.id, conv.mailboxId))
              .limit(1);

            if (mb?.csatEnabled) {
              const { survey, created } = await createCsatSurveyWithStatus({
                organizationId: orgId,
                conversationId: conv.id,
                mailboxId: conv.mailboxId,
                customerId: conv.customerId,
                assignedUserId: conv.assignedUserId || session.userId,
              });

              if (
                created &&
                (mb.csatPlacement || "on_close") === "on_close" &&
                conv.customerEmail
              ) {
                const csatPromise = sendStandaloneCsatEmail({
                  organizationId: orgId,
                  conversationId: conv.id,
                  mailboxId: conv.mailboxId,
                  surveyToken: survey.token,
                  agentName: session.name,
                  appOrigin: resolvePublicOrigin(request),
                }).catch((err) =>
                  console.warn(
                    `[csat] Failed standalone CSAT email for ${conv.id}:`,
                    err
                  )
                );
                const cfCtx = getCfExecutionContext();
                if (cfCtx?.waitUntil) {
                  cfCtx.waitUntil(csatPromise);
                } else {
                  void csatPromise;
                }
              }
            }
          } catch (csatErr) {
            console.warn(`[csat] Failed to create survey for ${conv.id}:`, csatErr);
          }
        }
      }
    }

    // Priority change
    if (body.priority && ["low", "normal", "high", "urgent"].includes(body.priority)) {
      updateValues.priority = body.priority;
      lineItemText = `changed priority to ${body.priority}`;
      actionType = "priority_changed";
    }

    // Assignee change
    if (body.assignedUserId !== undefined) {
      updateValues.assignedUserId = body.assignedUserId || null;
      actionType = "assignee_changed";
      if (body.assignedUserId) {
        const [assignee] = await db
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, body.assignedUserId))
          .limit(1);
        lineItemText = `assigned to ${assignee?.name || "an agent"}`;
      } else {
        lineItemText = "unassigned this conversation";
      }
    }

    // Team change
    if (body.assignedTeamId !== undefined) {
      if (body.assignedTeamId) {
        const [teamRow] = await db
          .select({ id: teams.id, name: teams.name })
          .from(teams)
          .where(
            and(
              eq(teams.id, String(body.assignedTeamId)),
              eq(teams.organizationId, orgId)
            )
          )
          .limit(1);

        if (!teamRow) {
          return NextResponse.json(
            { error: "Team not found." },
            { status: 400 }
          );
        }

        updateValues.assignedTeamId = teamRow.id;
        actionType = "team_changed";
        lineItemText = `assigned to team ${teamRow.name}`;
      } else {
        updateValues.assignedTeamId = null;
        actionType = "team_changed";
        lineItemText = "unassigned from team";
      }
    }

    // Star toggle
    if (body.isStarred !== undefined) {
      updateValues.isStarred = Boolean(body.isStarred);
    }

    // Add or remove tag
    if (body.addTagId) {
      const [tagObj] = await db
        .select()
        .from(tags)
        .where(
          and(
            eq(tags.id, String(body.addTagId)),
            eq(tags.organizationId, orgId)
          )
        )
        .limit(1);

      if (tagObj) {
        await db
          .insert(conversationTags)
          .values({
            organizationId: orgId,
            conversationId: conv.id,
            tagId: tagObj.id,
            addedByUserId: session.userId,
          })
          .onConflictDoNothing();
        lineItemText = `added tag #${tagObj.name}`;
        actionType = "tag_added";
      }
    }

    if (body.removeTagId) {
      const [tagObj] = await db
        .select()
        .from(tags)
        .where(
          and(
            eq(tags.id, String(body.removeTagId)),
            eq(tags.organizationId, orgId)
          )
        )
        .limit(1);

      await db
        .delete(conversationTags)
        .where(
          and(
            eq(conversationTags.conversationId, conv.id),
            eq(conversationTags.tagId, String(body.removeTagId))
          )
        );
      if (tagObj) {
        lineItemText = `removed tag #${tagObj.name}`;
        actionType = "tag_removed";
      }
    }

    const [updatedConv] = await db
      .update(conversations)
      .set(updateValues)
      .where(eq(conversations.id, conv.id))
      .returning();

    // Two-way write-back to Gmail for Spam & Star changes
    if (conv.gmailThreadId) {
      const addLabels: string[] = [];
      const removeLabels: string[] = [];

      if (body.status === "spam" && conv.status !== "spam") {
        addLabels.push("SPAM");
        removeLabels.push("INBOX");
      } else if (
        body.status &&
        body.status !== "spam" &&
        conv.status === "spam"
      ) {
        addLabels.push("INBOX");
        removeLabels.push("SPAM");
      }

      if (body.isStarred !== undefined && Boolean(body.isStarred) !== conv.isStarred) {
        if (Boolean(body.isStarred)) {
          addLabels.push("STARRED");
        } else {
          removeLabels.push("STARRED");
        }
      }

      if (addLabels.length > 0 || removeLabels.length > 0) {
        try {
          if (await shouldWriteBackToGmail(conv.mailboxId, orgId)) {
            await modifyGmailThreadLabels(
              conv.mailboxId,
              conv.gmailThreadId,
              addLabels,
              removeLabels,
              orgId
            );
          }
        } catch (gmailErr) {
          console.warn("[conv-patch] Failed to write back labels to Gmail:", gmailErr);
        }
      }
    }

    // Insert timeline line_item if action occurred
    if (lineItemText && actionType) {
      await db.insert(messages).values({
        organizationId: orgId,
        conversationId: conv.id,
        mailboxId: conv.mailboxId,
        type: "line_item",
        actionType,
        actionData: { text: lineItemText, byUserId: session.userId },
        bodyText: lineItemText,
        senderUserId: session.userId,
      });
    }

    // Emit domain event for real-time SSE stream & background workers
    const isAssigneeChanged =
      body.assignedUserId !== undefined &&
      (body.assignedUserId || null) !== (conv.assignedUserId || null);

    if (isAssigneeChanged) {
      await emitDomainEvent(db, {
        organizationId: orgId,
        eventType: "assignee.changed",
        conversationId: conv.id,
        mailboxId: conv.mailboxId,
        actorType: "user",
        actorId: session.userId,
        payload: {
          conversationId: conv.id,
          conversationNumber: conv.number,
          assignedUserId: updatedConv.assignedUserId,
          previousAssignedUserId: conv.assignedUserId,
          actorId: session.userId,
          subject: conv.subject,
        },
      });
    } else {
      await emitDomainEvent(db, {
        organizationId: orgId,
        eventType: "conversation.updated",
        conversationId: conv.id,
        mailboxId: conv.mailboxId,
        actorType: "user",
        actorId: session.userId,
        payload: {
          conversationId: conv.id,
          conversationNumber: conv.number,
          updates: body,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      conversation: updatedConv,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update conversation.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id: conversationId } = await context.params;
    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    const [existingConv] = await db
      .select({ id: conversations.id, mailboxId: conversations.mailboxId })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId)
        )
      )
      .limit(1);

    if (!existingConv) {
      return NextResponse.json(
        { error: "Conversation not found." },
        { status: 404 }
      );
    }

    const [hasReplyRolePerm, canAccessMailbox] = await Promise.all([
      hasPermission(session.userId, orgId, "conversations.reply"),
      canUserAccessMailbox(session.userId, orgId, existingConv.mailboxId, "reply"),
    ]);

    if (!hasReplyRolePerm || !canAccessMailbox) {
      return NextResponse.json(
        { error: "Forbidden: insufficient permissions to delete this conversation." },
        { status: 403 }
      );
    }

    const [updated] = await db
      .update(conversations)
      .set({ state: "deleted", updatedAt: new Date() })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId)
        )
      )
      .returning();

    if (!updated) {
      return NextResponse.json(
        { error: "Conversation not found." },
        { status: 404 }
      );
    }

    // Two-way write-back: Trash matching thread in Gmail or move to Deleted Items in Outlook
    if (updated.gmailThreadId) {
      try {
        if (await shouldWriteBackToGmail(updated.mailboxId, orgId)) {
          await trashGmailThread(
            updated.mailboxId,
            updated.gmailThreadId,
            orgId
          );
        } else {
          await moveOutlookConversationMessages({
            mailboxId: updated.mailboxId,
            organizationId: orgId,
            conversationId: updated.id,
            destinationId: "deleteditems",
          });
        }
      } catch (gmailErr) {
        console.warn("[conv-delete] Failed to move Gmail thread to Trash:", gmailErr);
      }
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: session.userId,
      action: "conversation.deleted",
      entityType: "conversation",
      entityId: updated.id,
      metadata: { number: updated.number },
    });

    return NextResponse.json({ ok: true, deleted: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to delete conversation.",
      },
      { status: 500 }
    );
  }
}


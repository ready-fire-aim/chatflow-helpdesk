import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { db as publicDb, getTenantDb, type DbClient } from "@/db";
import {
  conversationFollowers,
  conversations,
  mailboxConnections,
  mailboxes,
  mailboxPermissions,
  notificationPreferences,
  notifications,
  organizationMemberships,
  organizations,
  roles,
  users,
} from "@/db/schema";
import { sendViaMailboxProvider } from "@/lib/mailbox/router";
import {
  getUserPushTokens,
  sendExpoPushMessages,
  type ExpoPushMessage,
} from "@/lib/push/expo-push";
import { buildRfc5322Mime } from "./email-outbound";
import { getEffectiveAppOrigin } from "@/lib/public-origin";
import { TenantJobData } from "./boss";

export interface NotificationDispatchJobPayload extends TenantJobData {
  eventType: string;
  outboxEventId?: string;
  conversationId?: string;
  conversationNumber?: number;
  mailboxId?: string;
  subject?: string;
  customerEmail?: string;
  customerName?: string;
  preview?: string;
  assignedUserId?: string | null;
  actorId?: string | null;
  mentionedUserIds?: string[];
}

function isWithinQuietHours(
  enabled: boolean,
  startStr?: string | null,
  endStr?: string | null,
  timeZone = "UTC"
): boolean {
  if (!enabled || !startStr || !endStr) return false;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const hh = parts.find((p) => p.type === "hour")?.value || "00";
    const mm = parts.find((p) => p.type === "minute")?.value || "00";
    const current = `${hh === "24" ? "00" : hh}:${mm}`;

    if (startStr <= endStr) {
      return current >= startStr && current <= endStr;
    }
    // Wraps midnight (e.g., 22:00 to 08:00)
    return current >= startStr || current <= endStr;
  } catch {
    return false;
  }
}

async function addMailboxPermittedAndAdminRecipients(
  db: DbClient,
  organizationId: string,
  mailboxId: string,
  recipientUserIds: Set<string>
): Promise<void> {
  const [permittedUsers, adminMembers] = await Promise.all([
    db
      .select({ userId: mailboxPermissions.userId })
      .from(mailboxPermissions)
      .where(
        and(
          eq(mailboxPermissions.organizationId, organizationId),
          eq(mailboxPermissions.mailboxId, mailboxId),
          eq(mailboxPermissions.canView, true)
        )
      ),
    publicDb
      .select({
        userId: organizationMemberships.userId,
        roleSlug: roles.slug,
      })
      .from(organizationMemberships)
      .innerJoin(roles, eq(organizationMemberships.roleId, roles.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.status, "active")
        )
      ),
  ]);

  for (const p of permittedUsers) {
    if (p.userId) recipientUserIds.add(p.userId);
  }
  for (const m of adminMembers) {
    if (m.roleSlug === "admin") recipientUserIds.add(m.userId);
  }
}

/**
 * Worker processor: creates in-app notification rows and dispatches email
 * notifications for new conversations, customer replies, and ticket assignments.
 */
export async function processNotificationDispatchJob(
  data: NotificationDispatchJobPayload
): Promise<{ notifiedCount: number; emailsSentCount: number }> {
  const { organizationId, eventType, conversationId } = data;
  if (!organizationId || !conversationId) {
    return { notifiedCount: 0, emailsSentCount: 0 };
  }

  const db = getTenantDb(organizationId);

  const [conv] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.organizationId, organizationId)
      )
    )
    .limit(1);

  if (!conv) {
    return { notifiedCount: 0, emailsSentCount: 0 };
  }

  const [mailbox] = await db
    .select()
    .from(mailboxes)
    .where(eq(mailboxes.id, conv.mailboxId))
    .limit(1);

  const [org] = await publicDb
    .select({
      name: organizations.name,
      defaultTimezone: organizations.defaultTimezone,
    })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  // Determine notification metadata & target user IDs
  let notifType = "new_conversation";
  let prefKey = "new_conversation";
  let title = "";
  let bodyText = "";
  const recipientUserIds = new Set<string>();

  if (eventType === "conversation.created") {
    notifType = "new_conversation";
    prefKey = "new_conversation";
    title = `New ticket #${conv.number}: ${conv.subject || "(No Subject)"}`;
    bodyText = `${data.customerName || conv.customerEmail || "Customer"} — ${
      data.preview || conv.preview || ""
    }`.trim();

    if (conv.assignedUserId) {
      recipientUserIds.add(conv.assignedUserId);
    } else {
      await addMailboxPermittedAndAdminRecipients(
        db,
        organizationId,
        conv.mailboxId,
        recipientUserIds
      );
    }
  } else if (eventType === "assignee.changed") {
    const newAssigneeId = data.assignedUserId ?? conv.assignedUserId;
    if (!newAssigneeId || newAssigneeId === data.actorId) {
      return { notifiedCount: 0, emailsSentCount: 0 };
    }
    notifType = "assigned";
    prefKey = "assigned";
    title = `Ticket #${conv.number} assigned to you`;
    bodyText = conv.subject || "(No Subject)";
    recipientUserIds.add(newAssigneeId);
  } else if (eventType === "customer.replied") {
    notifType = "customer_reply";
    prefKey = "customer_reply";
    title = `Customer replied on #${conv.number}`;
    bodyText = `${data.customerName || conv.customerEmail || "Customer"}: ${
      data.preview || conv.preview || conv.subject || ""
    }`.trim();

    if (conv.assignedUserId) {
      recipientUserIds.add(conv.assignedUserId);
    }
    const followers = await db
      .select({ userId: conversationFollowers.userId })
      .from(conversationFollowers)
      .where(eq(conversationFollowers.conversationId, conv.id));
    for (const f of followers) {
      recipientUserIds.add(f.userId);
    }
    // Fallback for unassigned customer replies: notify permitted mailbox agents & admins
    if (recipientUserIds.size === 0) {
      await addMailboxPermittedAndAdminRecipients(
        db,
        organizationId,
        conv.mailboxId,
        recipientUserIds
      );
    }
  } else if (eventType === "note.added") {
    const mentionedIds = Array.isArray(data.mentionedUserIds)
      ? data.mentionedUserIds.filter((id) => id && id !== data.actorId)
      : [];
    notifType = "mentioned";
    prefKey = "mentioned";
    title =
      mentionedIds.length > 0
        ? `Mentioned you in a note on #${conv.number}`
        : `New internal note on #${conv.number}`;
    bodyText = data.preview || conv.subject || "";

    for (const mId of mentionedIds) {
      recipientUserIds.add(mId);
    }
    if (conv.assignedUserId && conv.assignedUserId !== data.actorId) {
      recipientUserIds.add(conv.assignedUserId);
    }
    const followers = await db
      .select({ userId: conversationFollowers.userId })
      .from(conversationFollowers)
      .where(eq(conversationFollowers.conversationId, conv.id));
    for (const f of followers) {
      if (f.userId !== data.actorId) recipientUserIds.add(f.userId);
    }
  } else {
    return { notifiedCount: 0, emailsSentCount: 0 };
  }

  if (recipientUserIds.size === 0) {
    return { notifiedCount: 0, emailsSentCount: 0 };
  }

  const targetUserIds = Array.from(recipientUserIds);
  const [userRows, prefRows, mailboxConnRows] = await Promise.all([
    publicDb
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        isActive: users.isActive,
      })
      .from(users)
      .where(inArray(users.id, targetUserIds)),
    db
      .select()
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.organizationId, organizationId),
          inArray(notificationPreferences.userId, targetUserIds)
        )
      ),
    db
      .select()
      .from(mailboxConnections)
      .where(eq(mailboxConnections.mailboxId, conv.mailboxId))
      .limit(1),
  ]);

  const prefByUser = new Map(prefRows.map((p) => [p.userId, p]));
  const conn = mailboxConnRows[0];

  // Any connected mailbox provider can deliver agent notification email via its adapter.
  const canSendMailboxEmail =
    Boolean(conn && conn.status === "connected" && mailbox);

  const appUrl = getEffectiveAppOrigin();
  const targetFolder = conv.assignedUserId ? "mine" : "unassigned";
  const actionUrl = `/inbox?folder=${targetFolder}&conversationId=${conv.id}`;
  const fullTicketUrl = `${appUrl.replace(/\/$/, "")}${actionUrl}`;
  const dedupeWindowStart = new Date(Date.now() - 15 * 1000);

  let notifiedCount = 0;
  let emailsSentCount = 0;
  const pushMessages: ExpoPushMessage[] = [];

  for (const user of userRows) {
    if (!user.isActive) continue;

    // Prevent Self-Notification: Never dispatch email notifications to the connected mailbox address itself
    const isMailboxEmail =
      mailbox?.email &&
      user.email.trim().toLowerCase() === mailbox.email.trim().toLowerCase();

    const pref = prefByUser.get(user.id);
    const inQuietHours = isWithinQuietHours(
      Boolean(pref?.quietHoursEnabled),
      pref?.quietHoursStart,
      pref?.quietHoursEnd,
      org?.defaultTimezone || "UTC"
    );

    const eventPref: { inApp: boolean; email: boolean; push?: boolean } =
      pref?.eventPreferences?.[prefKey] || {
        inApp: true,
        email: false, // Default is OFF to avoid notification floods and rate limits
        push: true,
      };

    let insertedId: string | null = null;

    if (eventPref.inApp) {
      // Deduplicate so outbox-dispatcher + in-process fallback never double-notify
      const [recentDup] = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.organizationId, organizationId),
            eq(notifications.recipientUserId, user.id),
            eq(notifications.conversationId, conv.id),
            eq(notifications.type, notifType),
            gte(notifications.createdAt, dedupeWindowStart)
          )
        )
        .limit(1);

      if (recentDup) {
        continue;
      }

      const [inserted] = await db
        .insert(notifications)
        .values({
          organizationId,
          recipientUserId: user.id,
          conversationId: conv.id,
          type: notifType,
          title: title.slice(0, 255),
          body: bodyText.slice(0, 1000),
          actionUrl,
          isRead: false,
          emailSent: false,
        })
        .returning({ id: notifications.id });

      insertedId = inserted?.id || null;
      notifiedCount++;
    }

    // Mobile push (Expo). Enabled by default unless the agent turned it off for this
    // event type; suppressed during quiet hours. Duplicate in-app events `continue`
    // above, so push inherits the same 15s dedupe window.
    if (eventPref.push !== false && !inQuietHours) {
      try {
        const tokens = await getUserPushTokens(organizationId, user.id);
        for (const to of tokens) {
          pushMessages.push({
            to,
            title: title.slice(0, 120),
            body: (bodyText || conv.subject || "").slice(0, 240),
            data: {
              type: notifType,
              organizationId,
              conversationId: conv.id,
              conversationNumber: conv.number,
              notificationId: insertedId,
            },
          });
        }
      } catch (pushErr) {
        console.warn(
          `[notifications] Push token lookup failed for ${user.email}:`,
          pushErr instanceof Error ? pushErr.message : pushErr
        );
      }
    }

    if (
      eventPref.email &&
      !isMailboxEmail &&
      !inQuietHours &&
      mailbox &&
      canSendMailboxEmail
    ) {
      try {
        const htmlEmail = `
          <div style="font-family:sans-serif;max-width:600px;margin:0 auto;color:#0f172a;">
            <p style="font-size:12px;color:#64748b;margin-bottom:4px;">${org?.name || "Support Platform"} · ${mailbox.name}</p>
            <h2 style="font-size:18px;margin:0 0 12px 0;">${title}</h2>
            <p style="font-size:14px;line-height:1.5;color:#334155;">${bodyText || conv.subject || ""}</p>
            <p style="margin-top:20px;">
              <a href="${fullTicketUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 16px;border-radius:6px;text-decoration:none;font-size:13px;font-weight:600;">
                View Ticket #${conv.number}
              </a>
            </p>
          </div>
        `;
        const plainEmail = `${title}\n\n${bodyText}\n\nView ticket #${conv.number}: ${fullTicketUrl}`;

        const rawMime = await buildRfc5322Mime({
          fromName: `${mailbox.name} Notifications`,
          fromEmail: mailbox.email,
          to: [user.email],
          subject: `[${org?.name || "HelpDesk"}] ${title}`,
          bodyText: plainEmail,
          bodyHtml: htmlEmail,
          extraHeaders: {
            "Auto-Submitted": "auto-generated",
            "X-Auto-Response-Suppress": "All",
            "X-HelpDesk-System-Email": "agent-notification",
          },
        });

        await sendViaMailboxProvider({
          mailboxId: mailbox.id,
          organizationId,
          rawMime,
        });

        emailsSentCount++;

        if (insertedId) {
          await db
            .update(notifications)
            .set({ emailSent: true })
            .where(eq(notifications.id, insertedId));
        }
      } catch (emailErr) {
        console.warn(
          `[notifications] Email delivery warning for ${user.email}:`,
          emailErr instanceof Error ? emailErr.message : emailErr
        );
      }
    }
  }

  if (pushMessages.length > 0) {
    await sendExpoPushMessages(pushMessages);
  }

  return { notifiedCount, emailsSentCount };
}


import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  conversations,
  notificationPreferences,
  notifications,
  users,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

const DEFAULT_ORG_ID = "11111111-1111-4111-8111-111111111111";

const DEFAULT_EVENT_PREFERENCES: Record<
  string,
  { inApp: boolean; email: boolean; push?: boolean }
> = {
  new_conversation: { inApp: true, email: false, push: true },
  assigned: { inApp: true, email: false, push: true },
  mentioned: { inApp: true, email: false, push: true },
  customer_reply: { inApp: true, email: false, push: true },
  sla_warning: { inApp: true, email: false, push: true },
  sla_breach: { inApp: true, email: false, push: true },
  mailbox_error: { inApp: true, email: false, push: true },
};

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({
        notifications: [],
        unreadCount: 0,
        preferences: {
          quietHoursEnabled: false,
          quietHoursStart: "22:00",
          quietHoursEnd: "08:00",
        },
      });
    }
    const orgId = session.organizationId;
    const db = getTenantDb(orgId);
    const userId = session.userId;

    const [existingRows, prefRows] = await Promise.all([
      db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.organizationId, orgId),
            eq(notifications.recipientUserId, userId)
          )
        )
        .orderBy(desc(notifications.createdAt))
        .limit(20),
      db
        .select()
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.organizationId, orgId),
            eq(notificationPreferences.userId, userId)
          )
        )
        .limit(1),
    ]);

    const [prefs] = prefRows;

    const unreadCount = existingRows.filter((n) => !n.isRead).length;

    return NextResponse.json({
      notifications: existingRows,
      unreadCount,
      preferences: prefs
        ? {
            ...prefs,
            eventPreferences: {
              ...DEFAULT_EVENT_PREFERENCES,
              ...(prefs.eventPreferences || {}),
            },
          }
        : {
            quietHoursEnabled: false,
            quietHoursStart: "22:00",
            quietHoursEnd: "08:00",
            eventPreferences: DEFAULT_EVENT_PREFERENCES,
          },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to load notifications",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgId = session.organizationId;
    const db = getTenantDb(orgId);
    const userId = session.userId;

    const body = await request.json();

    if (body.action === "mark_all_read") {
      await db
        .update(notifications)
        .set({ isRead: true, readAt: new Date() })
        .where(
          and(
            eq(notifications.organizationId, orgId),
            eq(notifications.recipientUserId, userId)
          )
        );
      return NextResponse.json({ ok: true });
    }

    if (body.action === "mark_read" && body.notificationId) {
      await db
        .update(notifications)
        .set({ isRead: true, readAt: new Date() })
        .where(
          and(
            eq(notifications.id, String(body.notificationId)),
            eq(notifications.organizationId, orgId)
          )
        );
      return NextResponse.json({ ok: true });
    }

    if (body.action === "update_preferences") {
      const quietHoursEnabled = Boolean(body.quietHoursEnabled);
      const quietHoursStart = String(body.quietHoursStart || "22:00");
      const quietHoursEnd = String(body.quietHoursEnd || "08:00");

      const [existingPref] = await db
        .select()
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.organizationId, orgId),
            eq(notificationPreferences.userId, userId)
          )
        )
        .limit(1);

      const mergedEventPreferences = {
        ...DEFAULT_EVENT_PREFERENCES,
        ...(existingPref?.eventPreferences || {}),
        ...(body.eventPreferences && typeof body.eventPreferences === "object"
          ? body.eventPreferences
          : {}),
      };

      if (existingPref) {
        await db
          .update(notificationPreferences)
          .set({
            quietHoursEnabled,
            quietHoursStart,
            quietHoursEnd,
            eventPreferences: mergedEventPreferences,
            updatedAt: new Date(),
          })
          .where(eq(notificationPreferences.id, existingPref.id));
      } else {
        await db.insert(notificationPreferences).values({
          organizationId: orgId,
          userId,
          quietHoursEnabled,
          quietHoursStart,
          quietHoursEnd,
          eventPreferences: mergedEventPreferences,
        });
      }

      return NextResponse.json({
        ok: true,
        preferences: {
          quietHoursEnabled,
          quietHoursStart,
          quietHoursEnd,
          eventPreferences: mergedEventPreferences,
        },
      });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update notifications",
      },
      { status: 500 }
    );
  }
}


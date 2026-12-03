import { NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth-session";
import { getUserPushTokens, sendExpoPushMessages } from "@/lib/push/expo-push";

/**
 * POST /api/notifications/devices/test
 * Sends a test push to every device the caller has registered in the active workspace.
 */
export async function POST() {
  try {
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const tokens = await getUserPushTokens(session.organizationId, session.userId);
    if (tokens.length === 0) {
      return NextResponse.json(
        {
          error:
            "No registered devices for this workspace. Open the mobile app on a device that supports push and sign in first.",
        },
        { status: 404 }
      );
    }

    const result = await sendExpoPushMessages(
      tokens.map((to) => ({
        to,
        title: "Test notification",
        body: `Push notifications are working for ${session.organizationName || "your workspace"}.`,
        data: { type: "test", organizationId: session.organizationId },
      }))
    );

    return NextResponse.json({ ok: true, devices: tokens.length, ...result });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to send test push.",
      },
      { status: 500 }
    );
  }
}

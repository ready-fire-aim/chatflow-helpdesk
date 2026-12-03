import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth-session";
import {
  isValidExpoPushToken,
  registerDevicePushToken,
  unregisterDevicePushToken,
} from "@/lib/push/expo-push";

/**
 * POST /api/notifications/devices
 * Registers (or re-points) the caller's mobile Expo push token to their active workspace.
 * Body: { expoPushToken: string, platform: "ios" | "android", deviceName?: string }
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const expoPushToken = String(body.expoPushToken || "").trim();
    const platform = String(body.platform || "").trim().toLowerCase();
    const deviceName = body.deviceName ? String(body.deviceName) : null;

    if (!isValidExpoPushToken(expoPushToken)) {
      return NextResponse.json(
        { error: "A valid Expo push token is required." },
        { status: 400 }
      );
    }
    if (platform !== "ios" && platform !== "android") {
      return NextResponse.json(
        { error: "platform must be 'ios' or 'android'." },
        { status: 400 }
      );
    }

    const device = await registerDevicePushToken({
      organizationId: session.organizationId,
      userId: session.userId,
      expoPushToken,
      platform,
      deviceName,
    });

    return NextResponse.json({
      ok: true,
      device: {
        id: device?.id,
        platform: device?.platform,
        organizationId: device?.organizationId,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to register device for push notifications.",
      },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/notifications/devices
 * Unregisters a device token (called on mobile sign-out).
 * Body: { expoPushToken: string }
 */
export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ ok: true });
    }

    const body = await request.json().catch(() => ({}));
    const expoPushToken = String(body.expoPushToken || "").trim();
    if (!expoPushToken) {
      return NextResponse.json({ ok: true });
    }

    await unregisterDevicePushToken({
      userId: session.userId,
      expoPushToken,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to unregister device.",
      },
      { status: 500 }
    );
  }
}

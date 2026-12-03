import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth-session";
import { verifyHelpScoutCredentials } from "@/lib/migration/helpscout/client";

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const body = await request.json();
    const { appId, appSecret } = body;

    if (!appId || !appSecret) {
      return NextResponse.json(
        { error: "Help Scout App ID and App Secret are required." },
        { status: 400 }
      );
    }

    const result = await verifyHelpScoutCredentials(appId, appSecret);

    return NextResponse.json({
      ok: true,
      user: result.user,
      mailboxes: result.mailboxes,
      counts: result.counts,
    });
  } catch (error: any) {
    console.error("[HelpScout Verify API] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to connect to Help Scout." },
      { status: 400 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getServerSession } from "@/lib/auth-session";
import {
  recordAgentPresence,
  removeAgentPresence,
  getActiveConversationViewers,
} from "@/lib/realtime/presence-store";

const DEFAULT_ORG_ID = "11111111-1111-4111-8111-111111111111";

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session?.userId || !session?.organizationId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const conversationId = request.nextUrl.searchParams.get("conversationId");
  if (!conversationId) {
    return NextResponse.json({ viewers: [] });
  }

  const viewers = getActiveConversationViewers(session.organizationId, conversationId);
  return NextResponse.json({ viewers });
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgId = session.organizationId;
    const userId = session.userId;
    const name = session.name;
    const email = session.email;
    const role = session.role;

    const body = await request.json();
    const conversationId = String(body.conversationId || "");
    const status =
      body.status === "typing_reply" || body.status === "typing_note"
        ? body.status
        : "viewing";

    if (!conversationId) {
      return NextResponse.json(
        { error: "conversationId is required" },
        { status: 400 }
      );
    }

    const viewers = recordAgentPresence(orgId, conversationId, {
      userId,
      name,
      email,
      role,
      status,
    });

    return NextResponse.json({ ok: true, viewers });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to update presence",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ ok: true });
    }
    const orgId = session.organizationId;
    const userId = session.userId;

    const body = await request.json().catch(() => ({}));
    const conversationId = String(body.conversationId || "");

    if (!conversationId) {
      return NextResponse.json({ ok: true });
    }

    const viewers = removeAgentPresence(orgId, conversationId, userId);

    return NextResponse.json({ ok: true, viewers });
  } catch {
    return NextResponse.json({ ok: true });
  }
}


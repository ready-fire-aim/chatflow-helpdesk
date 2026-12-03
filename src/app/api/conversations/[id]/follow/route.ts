import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { conversationFollowers, conversations, users } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";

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

    const followers = await db
      .select({
        userId: conversationFollowers.userId,
        userName: users.name,
        userEmail: users.email,
        followedAt: conversationFollowers.createdAt,
      })
      .from(conversationFollowers)
      .leftJoin(users, eq(conversationFollowers.userId, users.id))
      .where(
        and(
          eq(conversationFollowers.organizationId, orgId),
          eq(conversationFollowers.conversationId, conversationId)
        )
      );

    const isFollowing = followers.some((f) => f.userId === session.userId);

    return NextResponse.json({
      isFollowing,
      followers,
      count: followers.length,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load followers." },
      { status: 500 }
    );
  }
}

export async function POST(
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

    // Verify conversation exists
    const [conv] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId)
        )
      )
      .limit(1);

    if (!conv) {
      return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
    }

    // Check if user is already following
    const [existing] = await db
      .select()
      .from(conversationFollowers)
      .where(
        and(
          eq(conversationFollowers.organizationId, orgId),
          eq(conversationFollowers.conversationId, conversationId),
          eq(conversationFollowers.userId, session.userId)
        )
      )
      .limit(1);

    if (existing) {
      // Unfollow
      await db
        .delete(conversationFollowers)
        .where(eq(conversationFollowers.id, existing.id));

      return NextResponse.json({ isFollowing: false });
    } else {
      // Follow
      await db.insert(conversationFollowers).values({
        organizationId: orgId,
        conversationId,
        userId: session.userId,
      });

      return NextResponse.json({ isFollowing: true });
    }
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to toggle follow." },
      { status: 500 }
    );
  }
}


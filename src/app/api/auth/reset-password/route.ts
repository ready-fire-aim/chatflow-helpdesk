import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { users, verificationTokens } from "@/db/schema";
import { hashPassword, revokeUserSessions } from "@/lib/auth-session";
import { recordAuditLog } from "@/lib/audit";

const PASSWORD_RESET_PREFIX = "password_reset:";

function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

async function lookupValidResetRecord(rawToken: string) {
  const token = rawToken.trim();
  if (!token || token.length < 32) return null;

  const tokenHash = hashToken(token);
  const [tokenRow] = await db
    .select()
    .from(verificationTokens)
    .where(
      and(
        eq(verificationTokens.token, tokenHash),
        gt(verificationTokens.expires, new Date())
      )
    )
    .limit(1);

  if (!tokenRow || !tokenRow.identifier.startsWith(PASSWORD_RESET_PREFIX)) {
    return null;
  }

  const email = tokenRow.identifier
    .slice(PASSWORD_RESET_PREFIX.length)
    .trim()
    .toLowerCase();
  if (!email) return null;

  const [userRecord] = await db
    .select({
      id: users.id,
      email: users.email,
      isActive: users.isActive,
      emailVerified: users.emailVerified,
      activeOrganizationId: users.activeOrganizationId,
    })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (!userRecord || !userRecord.isActive) {
    return null;
  }

  return { tokenRow, userRecord };
}

export async function GET(request: NextRequest) {
  try {
    const rawToken = request.nextUrl.searchParams.get("token") || "";
    const match = await lookupValidResetRecord(rawToken);
    if (!match) {
      return NextResponse.json(
        {
          valid: false,
          error: "This password reset link is invalid or has expired.",
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      valid: true,
      email: match.userRecord.email,
    });
  } catch (err) {
    console.error("[auth/reset-password GET] Error:", err);
    return NextResponse.json(
      { valid: false, error: "Could not verify password reset link." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const rawToken = String(body.token || "");
    const password = String(body.password || "");
    const confirmPassword = String(body.confirmPassword || "");

    if (!rawToken) {
      return NextResponse.json(
        { error: "Missing password reset token." },
        { status: 400 }
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters long." },
        { status: 400 }
      );
    }

    if (password !== confirmPassword) {
      return NextResponse.json(
        { error: "Passwords do not match." },
        { status: 400 }
      );
    }

    const match = await lookupValidResetRecord(rawToken);
    if (!match) {
      return NextResponse.json(
        {
          error:
            "This password reset link is invalid or has expired. Please request a new one.",
        },
        { status: 400 }
      );
    }

    const { tokenRow, userRecord } = match;
    const newPasswordHash = hashPassword(password);

    await db
      .update(users)
      .set({
        passwordHash: newPasswordHash,
        emailVerified: userRecord.emailVerified ?? new Date(),
        updatedAt: new Date(),
      })
      .where(eq(users.id, userRecord.id));

    // Delete used reset token(s) so link cannot be reused
    await db
      .delete(verificationTokens)
      .where(eq(verificationTokens.identifier, tokenRow.identifier));

    // Revoke existing sessions so user signs in cleanly with the new password
    await revokeUserSessions(userRecord.id);

    await recordAuditLog({
      organizationId: userRecord.activeOrganizationId ?? null,
      actorUserId: userRecord.id,
      action: "auth.password_reset_completed",
      entityType: "user",
      entityId: userRecord.id,
      metadata: { email: userRecord.email },
    });

    return NextResponse.json({
      success: true,
      message: "Your password has been updated. You can now sign in.",
    });
  } catch (err) {
    console.error("[auth/reset-password POST] Error:", err);
    return NextResponse.json(
      { error: "Failed to reset password. Please try again." },
      { status: 500 }
    );
  }
}

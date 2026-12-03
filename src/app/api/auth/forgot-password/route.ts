import { NextRequest, NextResponse } from "next/server";
import { createHash, randomBytes } from "crypto";
import { eq, lt } from "drizzle-orm";
import { db } from "@/db";
import { users, verificationTokens } from "@/db/schema";
import { recordAuditLog } from "@/lib/audit";
import { buildPublicUrl } from "@/lib/public-origin";
import {
  canSendSystemEmail,
  sendPasswordResetEmail,
} from "@/lib/system-mailer";

const PASSWORD_RESET_PREFIX = "password_reset:";
const RESET_TTL_MINUTES = 60;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const email = String(body.email || "")
      .trim()
      .toLowerCase();

    if (!email || !EMAIL_REGEX.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    if (!(await canSendSystemEmail())) {
      return NextResponse.json(
        {
          error:
            "Password reset email is not configured yet. Add RESEND_API_KEY in Worker Secrets or connect a Gmail/Outlook/Zoho mailbox in Settings.",
        },
        { status: 503 }
      );
    }

    const [userRecord] = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        isActive: users.isActive,
        activeOrganizationId: users.activeOrganizationId,
      })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (userRecord && userRecord.isActive) {
      const identifier = `${PASSWORD_RESET_PREFIX}${userRecord.email.toLowerCase()}`;
      const rawToken = randomBytes(32).toString("hex");
      const tokenHash = createHash("sha256").update(rawToken).digest("hex");
      const expires = new Date(Date.now() + RESET_TTL_MINUTES * 60 * 1000);

      // Remove prior reset tokens for this user and prune expired rows
      await db
        .delete(verificationTokens)
        .where(eq(verificationTokens.identifier, identifier));
      await db
        .delete(verificationTokens)
        .where(lt(verificationTokens.expires, new Date()))
        .catch(() => {});

      await db.insert(verificationTokens).values({
        identifier,
        token: tokenHash,
        expires,
      });

      const resetUrl = buildPublicUrl(
        `/reset-password?token=${encodeURIComponent(rawToken)}`,
        request
      ).toString();

      await sendPasswordResetEmail({
        to: userRecord.email,
        name: userRecord.name,
        resetUrl,
        expiresInMinutes: RESET_TTL_MINUTES,
      });

      await recordAuditLog({
        organizationId: userRecord.activeOrganizationId ?? null,
        actorUserId: userRecord.id,
        action: "auth.password_reset_requested",
        entityType: "user",
        entityId: userRecord.id,
        metadata: { email: userRecord.email },
      });
    }

    // Always return generic success to avoid leaking whether an email is registered
    return NextResponse.json({
      success: true,
      message:
        "If an account exists for that email address, we've sent a password reset link.",
    });
  } catch (err) {
    console.error("[auth/forgot-password] Error:", err);
    return NextResponse.json(
      {
        error:
          "Failed to send password reset email. Please verify your email configuration (RESEND_API_KEY or connected OAuth mailbox) and try again.",
      },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { hashPassword, setSessionCookie } from "@/lib/auth-session";

function deriveDisplayNameFromEmail(email: string): string {
  const localPart = email.split("@")[0] || "";
  const formatted = localPart
    .replace(/[._-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return formatted || "User";
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const firstName = String(body.firstName || "").trim();
    const lastName = String(body.lastName || "").trim();
    const providedName = String(body.name || "").trim();
    const email = String(body.email || "")
      .trim()
      .toLowerCase();
    const password = String(body.password || "");
    const confirmPassword = String(body.confirmPassword || "");

    if (!email || !email.includes("@")) {
      return NextResponse.json(
        { error: "Please enter a valid work email address." },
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

    // Check email uniqueness
    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existingUser) {
      return NextResponse.json(
        {
          error:
            "An account with this email already exists. Please sign in to manage your organizations.",
        },
        { status: 409 }
      );
    }

    // Insert new user (display name defaults cleanly from email until updated in profile)
    const fullName =
      `${firstName} ${lastName}`.trim() ||
      providedName ||
      deriveDisplayNameFromEmail(email);
    const passwordHash = hashPassword(password);

    const [createdUser] = await db
      .insert(users)
      .values({
        name: fullName,
        email,
        passwordHash,
        isSuperAdmin: false,
        isActive: true,
        timezone: "UTC",
        activeOrganizationId: null,
      })
      .returning();

    // Set authenticated session cookie
    const token = await setSessionCookie({
      userId: createdUser.id,
      email: createdUser.email,
      name: createdUser.name,
      organizationId: "",
      organizationName: "Pending Onboarding",
      organizationSlug: "",
      role: "Customer",
      isSuperAdmin: false,
    });

    return NextResponse.json({
      success: true,
      token,
      redirectUrl: "/onboarding/workspace",
      user: {
        id: createdUser.id,
        email: createdUser.email,
        name: createdUser.name,
      },
    });
  } catch (err: unknown) {
    console.error("Registration error:", err);
    return NextResponse.json(
      { error: "An unexpected error occurred while creating your account." },
      { status: 500 }
    );
  }
}

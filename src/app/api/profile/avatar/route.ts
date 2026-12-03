import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { getStorageAdapter } from "@/lib/storage/adapter";

const ALLOWED_EXTENSIONS = new Set(["png", "jpg", "jpeg"]);
const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/jpg"]);
const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB

function extractAvatarStorageKey(imageUrl?: string | null): string | null {
  if (!imageUrl) return null;
  try {
    const idx = imageUrl.indexOf("?");
    if (idx === -1) return null;
    const params = new URLSearchParams(imageUrl.slice(idx + 1));
    const key = params.get("key");
    if (key && key.startsWith("avatars/") && !key.includes("..")) {
      return key;
    }
  } catch {
    // ignore malformed URL
  }
  return null;
}

export async function GET(request: NextRequest) {
  try {
    const key = request.nextUrl.searchParams.get("key") || "";
    if (!key || !key.startsWith("avatars/") || key.includes("..")) {
      return NextResponse.json({ error: "Invalid avatar key." }, { status: 400 });
    }

    const adapter = getStorageAdapter();
    const buffer = await adapter.getBuffer(key);

    const ext = key.split(".").pop()?.toLowerCase();
    const contentType = ext === "png" ? "image/png" : "image/jpeg";

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch {
    return NextResponse.json({ error: "Avatar not found." }, { status: 404 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json(
        { error: "Please select an image file to upload." },
        { status: 400 }
      );
    }

    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    if (!ALLOWED_EXTENSIONS.has(ext) || (file.type && !ALLOWED_MIME_TYPES.has(file.type.toLowerCase()))) {
      return NextResponse.json(
        { error: "Only PNG, JPG, and JPEG images are supported." },
        { status: 400 }
      );
    }

    if (file.size > MAX_AVATAR_BYTES) {
      return NextResponse.json(
        { error: "Avatar image must be 5 MB or smaller." },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const storageKey = `avatars/${session.userId}_${Date.now()}.${ext}`;

    const adapter = getStorageAdapter();

    // Clean up previous avatar from storage if one existed
    const [existingUser] = await db
      .select({ image: users.image })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1);
    const oldKey = extractAvatarStorageKey(existingUser?.image);
    if (oldKey) {
      await adapter.delete(oldKey).catch(() => {});
    }

    await adapter.upload(storageKey, buffer);

    const imageUrl = `/api/profile/avatar?key=${encodeURIComponent(storageKey)}`;

    await db
      .update(users)
      .set({ image: imageUrl })
      .where(eq(users.id, session.userId));

    return NextResponse.json({
      ok: true,
      imageUrl,
    });
  } catch (error) {
    console.error("[Avatar Upload] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to upload avatar.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const [existingUser] = await db
      .select({ image: users.image })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1);
    const oldKey = extractAvatarStorageKey(existingUser?.image);
    if (oldKey) {
      const adapter = getStorageAdapter();
      await adapter.delete(oldKey).catch(() => {});
    }

    await db
      .update(users)
      .set({ image: null })
      .where(eq(users.id, session.userId));

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to remove avatar.",
      },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { getTenantDb } from "@/db";
import { attachments } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import {
  buildStorageKey,
  getStorageAdapter,
} from "@/lib/storage/adapter";
import { validateAttachment } from "@/lib/storage/validation";

const DEFAULT_ORG_ID = "11111111-1111-4111-8111-111111111111";

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    const orgId = session?.organizationId || DEFAULT_ORG_ID;
    const userId = session?.userId || null;

    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const conversationId = formData.get("conversationId") as string | null;
    const messageId = formData.get("messageId") as string | null;
    const contentId = formData.get("contentId") as string | null;
    const isInline = formData.get("isInline") === "true";

    if (!file) {
      return NextResponse.json(
        { error: "No file provided in form data." },
        { status: 400 }
      );
    }

    // 1. Validate file size and extensions
    const validation = validateAttachment({
      name: file.name,
      size: file.size,
    });

    if (!validation.valid) {
      return NextResponse.json(
        { error: validation.error },
        { status: 400 }
      );
    }

    // 2. Build tenant-isolated storage key & upload buffer
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const storageKey = buildStorageKey(orgId, file.name);

    const adapter = getStorageAdapter();
    await adapter.upload(storageKey, buffer);

    const signedUrl = adapter.createSignedUrl(storageKey, 86400); // 24-hour signed link

    // 3. Record in `attachments` table if conversationId is provided
    let attachmentRecord = null;
    if (conversationId) {
      const db = getTenantDb(orgId);
      const [inserted] = await db
        .insert(attachments)
        .values({
          organizationId: orgId,
          conversationId,
          messageId: messageId || null,
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          sizeBytes: file.size,
          storageKey,
          contentId: contentId || null,
          isInline,
          uploadedByUserId: userId,
        })
        .returning();

      attachmentRecord = inserted;
    }

    return NextResponse.json({
      ok: true,
      attachment: {
        id: attachmentRecord?.id || null,
        fileName: file.name,
        sizeBytes: file.size,
        mimeType: file.type || "application/octet-stream",
        storageKey,
        signedUrl,
        contentId,
        isInline,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to upload attachment.",
      },
      { status: 500 }
    );
  }
}


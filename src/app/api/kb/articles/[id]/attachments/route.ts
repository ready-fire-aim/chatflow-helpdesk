import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { kbArticles, kbAttachments } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { canUserManageKb } from "@/lib/permissions";
import { DEFAULT_ORG_ID } from "@/lib/kb/helpers";
import { buildStorageKey, getStorageAdapter } from "@/lib/storage/adapter";
import { validateAttachment } from "@/lib/storage/validation";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || DEFAULT_ORG_ID;
    const db = getTenantDb(orgId);
    const allowed = await canUserManageKb(session.userId, orgId, "edit");
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: kb.edit permission required." },
        { status: 403 }
      );
    }

    const { id: articleId } = await context.params;
    const [article] = await db
      .select({ id: kbArticles.id })
      .from(kbArticles)
      .where(
        and(
          eq(kbArticles.id, articleId),
          eq(kbArticles.organizationId, orgId)
        )
      )
      .limit(1);

    if (!article) {
      return NextResponse.json(
        { error: "Article not found." },
        { status: 404 }
      );
    }

    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json(
        { error: "No file provided." },
        { status: 400 }
      );
    }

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

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const storageKey = buildStorageKey(orgId, file.name);

    const adapter = getStorageAdapter();
    await adapter.upload(storageKey, buffer);
    const signedUrl = adapter.createSignedUrl(storageKey, 86400);

    const [created] = await db
      .insert(kbAttachments)
      .values({
        organizationId: orgId,
        articleId,
        fileName: file.name,
        mimeType: file.type || "application/octet-stream",
        sizeBytes: file.size,
        storageKey,
      })
      .returning();

    return NextResponse.json({
      ok: true,
      attachment: {
        ...created,
        signedUrl,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to upload KB attachment.",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || DEFAULT_ORG_ID;
    const db = getTenantDb(orgId);
    const allowed = await canUserManageKb(session.userId, orgId, "edit");
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const { id: articleId } = await context.params;
    const attachmentId = request.nextUrl.searchParams.get("attachmentId");
    if (!attachmentId) {
      return NextResponse.json(
        { error: "attachmentId is required." },
        { status: 400 }
      );
    }

    await db
      .delete(kbAttachments)
      .where(
        and(
          eq(kbAttachments.id, attachmentId),
          eq(kbAttachments.articleId, articleId),
          eq(kbAttachments.organizationId, orgId)
        )
      );

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to delete KB attachment.",
      },
      { status: 500 }
    );
  }
}


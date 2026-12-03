import { NextRequest, NextResponse } from "next/server";
import { getTenantDb } from "@/db";
import { attachments } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { getStorageAdapter } from "@/lib/storage/adapter";
import { eq, and, isNull } from "drizzle-orm";

const DEFAULT_ORG_ID = "11111111-1111-4111-8111-111111111111";

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession();
    const orgId = session?.organizationId || DEFAULT_ORG_ID;
    const { id } = await params;

    if (!id) {
      return NextResponse.json({ error: "Attachment ID is required" }, { status: 400 });
    }

    const db = getTenantDb(orgId);
    const [att] = await db
      .select()
      .from(attachments)
      .where(and(eq(attachments.id, id), eq(attachments.organizationId, orgId)))
      .limit(1);

    if (!att) {
      return NextResponse.json({ error: "Attachment not found" }, { status: 404 });
    }

    // Safety check: only allow removing draft/un-sent attachments before message is posted
    if (att.messageId) {
      return NextResponse.json(
        { error: "Cannot delete an attachment already linked to a sent message" },
        { status: 403 }
      );
    }

    // Attempt deleting from storage adapter
    try {
      const adapter = getStorageAdapter();
      if (att.storageKey) {
        await adapter.delete(att.storageKey);
      }
    } catch (storageErr) {
      console.warn("Storage file cleanup warning:", storageErr);
    }

    // Delete row from database
    await db
      .delete(attachments)
      .where(and(eq(attachments.id, id), isNull(attachments.messageId)));

    return NextResponse.json({ ok: true, deletedId: id });
  } catch (error) {
    console.error("Failed to delete attachment:", error);
    return NextResponse.json(
      { error: "Failed to delete attachment" },
      { status: 500 }
    );
  }
}

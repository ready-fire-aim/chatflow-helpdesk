import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth-session";
import { getStorageAdapter } from "@/lib/storage/adapter";

export const dynamic = "force-dynamic";

const MIME_MAP: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  csv: "text/csv",
  txt: "text/plain",
  html: "text/html",
  json: "application/json",
  zip: "application/zip",
};

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ key: string[] }> }
) {
  try {
    const { key: keySegments } = await context.params;
    if (!keySegments || keySegments.length === 0) {
      return new NextResponse("Not Found", { status: 404 });
    }

    const storageKey = keySegments.join("/");
    const searchParams = request.nextUrl.searchParams;
    const expires = Number(searchParams.get("expires") || 0);
    const signature = searchParams.get("sig") || "";

    const adapter = getStorageAdapter();
    const hasValidSignature =
      expires > 0 &&
      signature !== "" &&
      adapter.verifySignedUrl(storageKey, expires, signature);

    // If signature is invalid or missing, fallback to authenticated tenant session check
    if (!hasValidSignature) {
      const session = await getServerSession();
      const fileOrgId = keySegments[0]; // first segment is always organizationId

      if (!session || session.organizationId !== fileOrgId) {
        return new NextResponse(
          "Access denied: invalid signature or unauthorized tenant",
          { status: 403 }
        );
      }
    }

    const buffer = await adapter.getBuffer(storageKey);
    const fileName = keySegments[keySegments.length - 1];
    const ext = fileName.split(".").pop()?.toLowerCase() || "";
    const contentType = MIME_MAP[ext] || "application/octet-stream";

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": buffer.length.toString(),
        "Content-Disposition": `inline; filename="${encodeURIComponent(fileName)}"`,
        "Cache-Control": "private, max-age=86400",
      },
    });
  } catch (err) {
    console.error("[storage-download] Error serving file:", err);
    return new NextResponse("File not found or storage error", { status: 404 });
  }
}


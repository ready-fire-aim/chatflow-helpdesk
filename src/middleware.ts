import { NextRequest, NextResponse } from "next/server";
import { buildPublicUrl } from "@/lib/public-origin";
import { getEnvVar } from "@/cloudflare/env";

const PROTECTED_PREFIXES = [
  "/inbox",
  "/conversations",
  "/settings",
  "/customers",
  "/workflows",
  "/sla",
  "/reports",
  "/knowledge-base",
  "/mailboxes",
  "/onboarding",
];

function getMiddlewareAuthSecret(): string {
  return (
    getEnvVar("AUTH_SECRET") ||
    "dev-auth-secret-change-in-production-32-bytes-minimum-key"
  );
}

function base64UrlToUint8Array(base64Url: string): Uint8Array {
  const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
  const pad = base64.length % 4 === 0 ? "" : "=".repeat(4 - (base64.length % 4));
  const binary = atob(base64 + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function verifyEdgeSessionToken(token: string): Promise<boolean> {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return false;
    const [dataB64, sigB64] = parts;
    if (!dataB64 || !sigB64) return false;

    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(getMiddlewareAuthSecret()),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sigBuffer = await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(dataB64)
    );
    const expectedSig = uint8ArrayToBase64Url(new Uint8Array(sigBuffer));
    if (sigB64 !== expectedSig) return false;

    const decodedJson = new TextDecoder().decode(base64UrlToUint8Array(dataB64));
    const payload = JSON.parse(decodedJson) as {
      userId?: string;
      sessionId?: string;
      exp?: number;
    };

    if (!payload.userId || !payload.sessionId) return false;
    if (payload.exp && Math.floor(Date.now() / 1000) > payload.exp) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const isProtectedRoute = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  if (isProtectedRoute) {
    const sessionToken = request.cookies.get("hs_session")?.value;
    const isValid = sessionToken
      ? await verifyEdgeSessionToken(sessionToken)
      : false;

    if (!isValid) {
      const loginUrl = buildPublicUrl("/login", request);
      loginUrl.searchParams.set("callbackUrl", `${pathname}${request.nextUrl.search}`);
      const response = NextResponse.redirect(loginUrl);
      if (sessionToken) {
        response.cookies.delete("hs_session");
      }
      return response;
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/inbox/:path*",
    "/conversations/:path*",
    "/settings/:path*",
    "/customers/:path*",
    "/workflows/:path*",
    "/sla/:path*",
    "/reports/:path*",
    "/knowledge-base/:path*",
    "/mailboxes/:path*",
    "/onboarding/:path*",
  ],
};

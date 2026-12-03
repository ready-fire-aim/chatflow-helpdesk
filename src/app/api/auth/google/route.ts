import { NextRequest, NextResponse } from "next/server";
import { buildPublicUrl } from "@/lib/public-origin";

const SAFE_PLAN_RE = /^[a-z0-9_-]{1,40}$/i;

function sanitizeCallbackUrl(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\")
  ) {
    return undefined;
  }
  return trimmed;
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const rawMode = searchParams.get("mode") || "login";
  const mode =
    rawMode === "register" || rawMode === "invite" ? rawMode : "login";
  const rawPlan = searchParams.get("plan")?.trim() || "";
  const plan = SAFE_PLAN_RE.test(rawPlan) ? rawPlan.toLowerCase() : undefined;
  const callbackUrl = sanitizeCallbackUrl(searchParams.get("callbackUrl"));

  const clientId = process.env.GOOGLE_CLIENT_ID || "";
  const isPlaceholder =
    !clientId ||
    clientId.includes("your-google-oauth-client-id") ||
    clientId === "";

  // If real Google OAuth credentials are configured, redirect to Google OAuth 2.0 consent screen
  if (!isPlaceholder) {
    const redirectUri = buildPublicUrl(
      "/api/auth/google/callback",
      request
    ).toString();

    const statePayload: {
      mode: "login" | "register" | "invite";
      plan?: string;
      callbackUrl?: string;
    } = { mode };
    if (plan) statePayload.plan = plan;
    if (callbackUrl) statePayload.callbackUrl = callbackUrl;

    const encodedState = Buffer.from(
      JSON.stringify(statePayload),
      "utf8"
    ).toString("base64url");

    const googleAuthUrl = new URL(
      "https://accounts.google.com/o/oauth2/v2/auth"
    );
    googleAuthUrl.searchParams.set("client_id", clientId);
    googleAuthUrl.searchParams.set("redirect_uri", redirectUri);
    googleAuthUrl.searchParams.set("response_type", "code");
    googleAuthUrl.searchParams.set("scope", "openid email profile");
    googleAuthUrl.searchParams.set("access_type", "online");
    googleAuthUrl.searchParams.set("prompt", "select_account");
    googleAuthUrl.searchParams.set("state", encodedState);

    return NextResponse.redirect(googleAuthUrl.toString());
  }

  // Otherwise redirect back with ?google_oauth=setup_required so the UI shows the setup notice
  const targetPath = mode === "register" ? "/register" : "/login";
  const url = buildPublicUrl(targetPath, request);
  url.searchParams.set("google_oauth", "setup_required");
  return NextResponse.redirect(url);
}

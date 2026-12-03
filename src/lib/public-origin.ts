import type { NextRequest } from "next/server";
import { getEnvVar } from "@/cloudflare/env";

type RequestLike = Request | NextRequest;

const globalForOrigin = globalThis as unknown as {
  __helpdeskLastPublicOrigin?: string;
};

const INTERNAL_BIND_HOST_RE = /^(127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/i;
const LOOPBACK_HOST_RE =
  /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[a-z0-9-]+\.localhost)(:\d+)?$/i;
const INVALID_HOST_CHARS_RE = /[\s/@\\"'<>]/;

function firstHeaderValue(raw: string | null): string {
  if (!raw) return "";
  return raw.split(",")[0]?.trim() || "";
}

function normalizeProto(raw: string): "http" | "https" | null {
  const lower = raw.toLowerCase().replace(/:$/, "");
  if (lower === "http" || lower === "https") {
    return lower;
  }
  return null;
}

function isInternalBindHost(host: string): boolean {
  const lower = host.toLowerCase();
  return INTERNAL_BIND_HOST_RE.test(lower) || lower === "localhost:6087";
}

function tryBuildOrigin(proto: "http" | "https", host: string): string | null {
  if (!host || INVALID_HOST_CHARS_RE.test(host)) {
    return null;
  }
  try {
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return null;
  }
}

function getConfiguredAppOrigin(): string | null {
  const raw = getEnvVar("NEXT_PUBLIC_APP_URL").trim();
  if (!raw || raw.includes("your-subdomain")) {
    return null;
  }
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

export function rememberPublicOrigin(origin: string): void {
  if (!origin) return;
  try {
    const parsed = new URL(origin);
    if (!isInternalBindHost(parsed.host)) {
      globalForOrigin.__helpdeskLastPublicOrigin = parsed.origin;
    }
  } catch {
    // ignore invalid origin
  }
}

/**
 * Resolves the effective application base origin for background jobs (CSAT links,
 * notification emails) when no incoming Request object is directly passed:
 *   1. Explicitly configured `NEXT_PUBLIC_APP_URL`
 *   2. Most recently observed public request origin (e.g. `http://localhost:8787` or `https://*.workers.dev`)
 *   3. Local fallback `http://localhost:3000`
 */
export function getEffectiveAppOrigin(): string {
  return (
    getConfiguredAppOrigin() ||
    globalForOrigin.__helpdeskLastPublicOrigin ||
    "http://localhost:3000"
  );
}

function getRequestFallbackOrigin(request: RequestLike): string {
  if ("nextUrl" in request && request.nextUrl?.origin) {
    return request.nextUrl.origin;
  }
  try {
    return new URL(request.url).origin;
  } catch {
    return "http://localhost:3000";
  }
}

/**
 * Resolves the externally visible public origin (scheme + host) for an incoming
 * HTTP request. Safe to import in both Edge middleware and Node route handlers.
 *
 * Prevents Next.js behind Nginx (`proxy_pass http://127.0.0.1:6087`) from
 * emitting internal `localhost:6087` / `127.0.0.1:6087` redirect URLs.
 */
export function resolvePublicOrigin(request: RequestLike): string {
  const forwardedHost = firstHeaderValue(
    request.headers.get("x-forwarded-host")
  );
  const forwardedProto = normalizeProto(
    firstHeaderValue(request.headers.get("x-forwarded-proto"))
  );
  const host = firstHeaderValue(request.headers.get("host"));
  const configuredOrigin = getConfiguredAppOrigin();

  // 1. Prefer valid non-internal X-Forwarded-Host from reverse proxy / tunnel
  if (forwardedHost && !isInternalBindHost(forwardedHost)) {
    const proto =
      forwardedProto || (LOOPBACK_HOST_RE.test(forwardedHost) ? "http" : "https");
    const origin = tryBuildOrigin(proto, forwardedHost);
    if (origin) {
      rememberPublicOrigin(origin);
      return origin;
    }
  }

  // 2. Fall back to non-internal Host header (e.g. direct proxy Host or local dev localhost:8787)
  if (host && !isInternalBindHost(host)) {
    let proto: "http" | "https" = forwardedProto || "https";
    if (!forwardedProto) {
      if (LOOPBACK_HOST_RE.test(host)) {
        const fallbackOrigin = getRequestFallbackOrigin(request);
        proto = fallbackOrigin.startsWith("https://") ? "https" : "http";
      } else if (configuredOrigin) {
        try {
          const configured = new URL(configuredOrigin);
          if (configured.host.toLowerCase() === host.toLowerCase()) {
            proto = configured.protocol === "http:" ? "http" : "https";
          }
        } catch {
          // keep default https
        }
      }
    }
    const origin = tryBuildOrigin(proto, host);
    if (origin) {
      rememberPublicOrigin(origin);
      return origin;
    }
  }

  // 3. Configured public app URL (covers internal health checks / direct 127.0.0.1:6087 hits)
  if (configuredOrigin) {
    return configuredOrigin;
  }

  // 4. Final fallback to request URL origin
  const finalOrigin = getRequestFallbackOrigin(request);
  rememberPublicOrigin(finalOrigin);
  return finalOrigin;
}

/**
 * Builds an absolute URL rooted at the resolved public origin for safe
 * `NextResponse.redirect(...)` calls and OAuth `redirect_uri` values.
 */
export function buildPublicUrl(pathOrUrl: string, request: RequestLike): URL {
  return new URL(pathOrUrl, resolvePublicOrigin(request));
}

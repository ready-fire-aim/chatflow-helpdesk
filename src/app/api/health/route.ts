import { NextResponse } from "next/server";
import { count } from "drizzle-orm";
import { db } from "@/db";
import { organizations } from "@/db/schema";
import { getRuntimeEnv } from "@/env";
import { SYSTEM_DEFAULTS } from "@/lib/constants";

/**
 * GET /api/health
 * Checks Cloudflare D1 connectivity and runtime status.
 */
export async function GET() {
  const startedAt = Date.now();
  const env = getRuntimeEnv();

  try {
    const [row] = await db.select({ total: count() }).from(organizations);
    const latencyMs = Date.now() - startedAt;

    return NextResponse.json(
      {
        status: "ok",
        architecture: "cloudflare-workers-d1-r2",
        environment: env.NODE_ENV,
        database: {
          status: "connected",
          provider: "cloudflare-d1",
          organizationsCount: Number(row?.total ?? 0),
          latencyMs,
        },
        defaults: {
          maxAgentsPerTenant: SYSTEM_DEFAULTS.MAX_AGENTS_PER_TENANT,
          undoSendTimeoutSeconds: SYSTEM_DEFAULTS.UNDO_SEND_TIMEOUT_SECONDS,
          storageProvider: "r2",
        },
        timestamp: new Date().toISOString(),
      },
      { status: 200 }
    );
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const message =
      error instanceof Error ? error.message : "Database connection error";

    return NextResponse.json(
      {
        status: "degraded",
        architecture: "cloudflare-workers-d1-r2",
        environment: env.NODE_ENV,
        database: {
          status: "disconnected",
          latencyMs,
          error: message,
        },
        timestamp: new Date().toISOString(),
      },
      { status: 200 }
    );
  }
}

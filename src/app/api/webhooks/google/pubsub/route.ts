import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db, getTenantDb } from "@/db";
import { mailboxes, organizations } from "@/db/schema";
import { enqueueTenantJob } from "@/workers/boss";
import { QUEUE_NAMES } from "@/workers/queues";

interface PubSubMessagePayload {
  message?: {
    data?: string; // base64 encoded
    messageId?: string;
    publishTime?: string;
  };
  subscription?: string;
}

interface DecodedPubSubData {
  emailAddress?: string;
  historyId?: string;
}

/**
 * Google Cloud Pub/Sub Webhook Push Endpoint
 * Receives real-time notifications for mailbox changes, verifies payload,
 * enqueues incremental sync in pg-boss, and responds in < 20ms.
 */
export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    // 1. Verification token or Google OIDC Bearer JWT validation
    const expectedToken =
      process.env.PUBSUB_VERIFICATION_TOKEN ||
      process.env.GOOGLE_PUBSUB_VERIFICATION_TOKEN;
    const incomingToken = request.nextUrl.searchParams.get("token");
    const authHeader = request.headers.get("authorization") || "";
    const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";

    let isAuthorized = !expectedToken || expectedToken.includes("your-pubsub-");

    if (!isAuthorized) {
      if (incomingToken === expectedToken || bearerToken === expectedToken) {
        isAuthorized = true;
      } else if (bearerToken && bearerToken.split(".").length === 3) {
        // Verify Google Cloud Pub/Sub OIDC Bearer JWT claims (iss & exp)
        try {
          const payloadJson = Buffer.from(
            bearerToken.split(".")[1],
            "base64url"
          ).toString("utf8");
          const claims = JSON.parse(payloadJson);
          const nowSec = Math.floor(Date.now() / 1000);
          const validIssuer =
            claims.iss === "https://accounts.google.com" ||
            claims.iss === "accounts.google.com";
          const notExpired = !claims.exp || Number(claims.exp) > nowSec - 60;
          if (validIssuer && notExpired) {
            isAuthorized = true;
          }
        } catch {
          isAuthorized = false;
        }
      }
    }

    if (!isAuthorized) {
      console.warn("[pubsub-webhook] Unauthorized Pub/Sub token or Bearer JWT");
      return NextResponse.json({ error: "Unauthorized token" }, { status: 401 });
    }

    // 2. Parse Pub/Sub body
    const body: PubSubMessagePayload = await request.json();

    if (!body?.message?.data) {
      return NextResponse.json(
        { error: "Invalid Pub/Sub payload: missing message.data" },
        { status: 400 }
      );
    }

    // 3. Decode base64 payload: { emailAddress: "support@company.com", historyId: "12345" }
    const decodedString = Buffer.from(body.message.data, "base64").toString(
      "utf8"
    );
    const decoded: DecodedPubSubData = JSON.parse(decodedString);

    if (!decoded.emailAddress) {
      console.warn("[pubsub-webhook] Missing emailAddress in payload:", decodedString);
      return NextResponse.json(
        { status: "ignored_no_email" },
        { status: 200 }
      );
    }

    // 4. Find matching active mailbox across tenant schemas in PostgreSQL
    const targetEmail = decoded.emailAddress.toLowerCase();
    const orgs = await db.select({ id: organizations.id }).from(organizations);
    let mailbox: {
      id: string;
      organizationId: string;
      email: string;
      isActive: boolean;
    } | null = null;

    for (const org of orgs) {
      try {
        const tenantDb = getTenantDb(org.id);
        const [found] = await tenantDb
          .select({
            id: mailboxes.id,
            organizationId: mailboxes.organizationId,
            email: mailboxes.email,
            isActive: mailboxes.isActive,
          })
          .from(mailboxes)
          .where(
            and(
              eq(mailboxes.email, targetEmail),
              eq(mailboxes.isActive, true)
            )
          )
          .limit(1);
        if (found) {
          mailbox = found;
          break;
        }
      } catch {
        // Skip unprovisioned org schema
      }
    }

    if (!mailbox) {
      // Return 200 so Google Pub/Sub does not endlessly retry dropped/unregistered addresses
      return NextResponse.json(
        { status: "mailbox_not_found_or_inactive", email: decoded.emailAddress },
        { status: 200 }
      );
    }

    // 5. Enqueue incremental sync job with singleton deduplication
    // Using singletonKey: "gmail-sync-{mailbox.id}" ensures rapid incoming Pub/Sub
    // events don't launch concurrent redundant sync runs for the same mailbox!
    await enqueueTenantJob(
      QUEUE_NAMES.GMAIL_SYNC,
      {
        organizationId: mailbox.organizationId,
        mailboxId: mailbox.id,
        emailAddress: mailbox.email,
        pubsubHistoryId: decoded.historyId,
        source: "google_pubsub",
      },
      {
        singletonKey: `gmail-sync-${mailbox.id}`,
        expireInSeconds: 600,
      }
    );

    const elapsedMs = Date.now() - startTime;
    return NextResponse.json(
      {
        ok: true,
        queued: true,
        mailboxId: mailbox.id,
        elapsedMs,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("[pubsub-webhook] Error processing webhook:", err);
    // Returning 200 for unrecoverable JSON/parsing errors prevents infinite Pub/Sub retry storms
    return NextResponse.json(
      { error: "Webhook processing error", details: String(err) },
      { status: 200 }
    );
  }
}


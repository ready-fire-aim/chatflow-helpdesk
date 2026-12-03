import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import {
  gmailWatchStates,
  mailboxConnections,
  organizations,
} from "@/db/schema";
import { enqueueTenantJob } from "@/workers/boss";
import { startBackgroundOutlookSync } from "@/workers/outlook-sync";
import { QUEUE_NAMES } from "@/workers/queues";

/**
 * Microsoft Graph change notifications.
 * Validation: GET/POST with ?validationToken=... must echo the token as plain text.
 */
export async function GET(request: NextRequest) {
  const validationToken = request.nextUrl.searchParams.get("validationToken");
  if (validationToken) {
    return new NextResponse(validationToken, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }
  return NextResponse.json({ ok: true });
}

export async function POST(request: NextRequest) {
  const validationToken = request.nextUrl.searchParams.get("validationToken");
  if (validationToken) {
    return new NextResponse(validationToken, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }

  const expectedState = process.env.MICROSOFT_WEBHOOK_CLIENT_STATE || "";
  let body: {
    value?: Array<{
      subscriptionId?: string;
      clientState?: string;
      resource?: string;
      changeType?: string;
    }>;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const notifications = body.value || [];
  for (const note of notifications) {
    if (
      expectedState &&
      !expectedState.includes("your-") &&
      note.clientState !== expectedState
    ) {
      console.warn(
        "[microsoft-graph-webhook] clientState mismatch — ignoring notification"
      );
      continue;
    }

    const subscriptionId = note.subscriptionId;
    if (!subscriptionId) continue;

    const orgs = await publicDb
      .select({ id: organizations.id })
      .from(organizations);

    for (const org of orgs) {
      try {
        const tenantDb = getTenantDb(org.id);
        const [watch] = await tenantDb
          .select({
            mailboxId: gmailWatchStates.mailboxId,
            organizationId: gmailWatchStates.organizationId,
          })
          .from(gmailWatchStates)
          .where(eq(gmailWatchStates.topicName, subscriptionId))
          .limit(1);

        if (!watch) continue;

        const [conn] = await tenantDb
          .select({ provider: mailboxConnections.provider })
          .from(mailboxConnections)
          .where(
            and(
              eq(mailboxConnections.mailboxId, watch.mailboxId),
              eq(mailboxConnections.provider, "outlook_oauth")
            )
          )
          .limit(1);

        if (!conn) continue;

        try {
          await enqueueTenantJob(QUEUE_NAMES.OUTLOOK_SYNC, {
            organizationId: watch.organizationId,
            mailboxId: watch.mailboxId,
            mode: "incremental",
            source: "microsoft_graph_webhook",
          });
        } catch {
          startBackgroundOutlookSync({
            organizationId: watch.organizationId,
            mailboxId: watch.mailboxId,
            mode: "incremental",
            source: "microsoft_graph_webhook",
          });
        }
        break;
      } catch {
        // Skip orgs whose tenant schema is not provisioned
      }
    }
  }

  // Graph expects a quick 202/200 ack
  return NextResponse.json({ ok: true }, { status: 202 });
}

import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import { mailboxConnections, organizations } from "@/db/schema";
import { enqueueTenantJob } from "@/workers/boss";
import { startBackgroundZohoSync } from "@/workers/zoho-sync";
import { QUEUE_NAMES } from "@/workers/queues";

/**
 * Zoho Mail webhook receiver.
 * Zoho notification payloads vary by plan; we resolve mailbox by account email
 * or accountId and enqueue an incremental sync.
 */
export async function POST(request: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const nested =
    (body.data as Record<string, unknown> | undefined) ||
    (body.payload as Record<string, unknown> | undefined) ||
    body;

  const accountId = String(
    nested.accountId ||
      nested.account_id ||
      body.accountId ||
      body.account_id ||
      ""
  ).trim();
  const email = String(
    nested.emailAddress ||
      nested.toAddress ||
      nested.mailboxAddress ||
      body.email ||
      ""
  )
    .trim()
    .toLowerCase();

  if (!accountId && !email) {
    return NextResponse.json({ ok: true, ignored: true }, { status: 202 });
  }

  const orgs = await publicDb
    .select({ id: organizations.id })
    .from(organizations);

  for (const org of orgs) {
    try {
      const tenantDb = getTenantDb(org.id);
      const connections = await tenantDb
        .select({
          mailboxId: mailboxConnections.mailboxId,
          organizationId: mailboxConnections.organizationId,
          providerAccountId: mailboxConnections.providerAccountId,
          googleEmail: mailboxConnections.googleEmail,
        })
        .from(mailboxConnections)
        .where(
          and(
            eq(mailboxConnections.provider, "zoho_oauth"),
            eq(mailboxConnections.status, "connected")
          )
        );

      const match = connections.find((c) => {
        if (accountId && c.providerAccountId?.includes(`|${accountId}`)) {
          return true;
        }
        if (accountId && c.providerAccountId === accountId) return true;
        if (email && c.googleEmail?.toLowerCase() === email) return true;
        return false;
      });

      if (!match) continue;

      try {
        await enqueueTenantJob(QUEUE_NAMES.ZOHO_SYNC, {
          organizationId: match.organizationId,
          mailboxId: match.mailboxId,
          mode: "incremental",
          source: "zoho_mail_webhook",
        });
      } catch {
        startBackgroundZohoSync({
          organizationId: match.organizationId,
          mailboxId: match.mailboxId,
          mode: "incremental",
          source: "zoho_mail_webhook",
        });
      }
      break;
    } catch {
      // Skip unprovisioned tenant schemas
    }
  }

  return NextResponse.json({ ok: true }, { status: 202 });
}

export async function GET() {
  return NextResponse.json({ ok: true, provider: "zoho" });
}

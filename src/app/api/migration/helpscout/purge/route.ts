import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  attachments,
  conversations,
  customerCompanies,
  customers,
  customFields,
  tags,
  teams,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { getStorageAdapter } from "@/lib/storage/adapter";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    const [[convRow], [custRow], [compRow], [tagRow], [teamRow], [fieldRow]] =
      await Promise.all([
        db
          .select({ count: sql<number>`count(*)` })
          .from(conversations)
          .where(
            and(
              eq(conversations.organizationId, orgId),
              eq(conversations.externalSource, "helpscout")
            )
          ),
        db
          .select({ count: sql<number>`count(*)` })
          .from(customers)
          .where(
            and(
              eq(customers.organizationId, orgId),
              eq(customers.externalSource, "helpscout")
            )
          ),
        db
          .select({ count: sql<number>`count(*)` })
          .from(customerCompanies)
          .where(
            and(
              eq(customerCompanies.organizationId, orgId),
              eq(customerCompanies.externalSource, "helpscout")
            )
          ),
        db
          .select({ count: sql<number>`count(*)` })
          .from(tags)
          .where(
            and(
              eq(tags.organizationId, orgId),
              eq(tags.externalSource, "helpscout")
            )
          ),
        db
          .select({ count: sql<number>`count(*)` })
          .from(teams)
          .where(
            and(
              eq(teams.organizationId, orgId),
              eq(teams.externalSource, "helpscout")
            )
          ),
        db
          .select({ count: sql<number>`count(*)` })
          .from(customFields)
          .where(
            and(
              eq(customFields.organizationId, orgId),
              eq(customFields.externalSource, "helpscout")
            )
          ),
      ]);

    const totalCount =
      (convRow?.count || 0) +
      (custRow?.count || 0) +
      (compRow?.count || 0) +
      (tagRow?.count || 0) +
      (teamRow?.count || 0) +
      (fieldRow?.count || 0);

    return NextResponse.json({
      count: totalCount,
      conversationsCount: convRow?.count || 0,
    });
  } catch (error: any) {
    console.error("[HelpScout Purge GET] Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);
    const storage = getStorageAdapter();

    // 1. Find existing imported conversations & their attachment storage keys
    const existingConvs = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, orgId),
          eq(conversations.externalSource, "helpscout")
        )
      );

    const convIds = existingConvs.map((c) => c.id);
    const count = convIds.length;

    if (convIds.length > 0) {
      const attRows: Array<{ storageKey: string | null }> = [];
      for (let i = 0; i < convIds.length; i += 80) {
        const chunk = convIds.slice(i, i + 80);
        const rows = await db
          .select({ storageKey: attachments.storageKey })
          .from(attachments)
          .where(inArray(attachments.conversationId, chunk));
        attRows.push(...rows);
      }

      for (const att of attRows) {
        if (att.storageKey) {
          await storage.delete(att.storageKey).catch(() => {});
        }
      }

      // Cascades to messages, attachments, and conversation_tags
      await db
        .delete(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            eq(conversations.externalSource, "helpscout")
          )
        );
    }

    // 2. Purge imported Help Scout customers (cascades to customer_emails, notes, tags)
    const deletedCustomers = await db
      .delete(customers)
      .where(
        and(
          eq(customers.organizationId, orgId),
          eq(customers.externalSource, "helpscout")
        )
      )
      .returning({ id: customers.id });

    // 3. Purge imported Help Scout client companies
    const deletedCompanies = await db
      .delete(customerCompanies)
      .where(
        and(
          eq(customerCompanies.organizationId, orgId),
          eq(customerCompanies.externalSource, "helpscout")
        )
      )
      .returning({ id: customerCompanies.id });

    // 4. Purge imported Help Scout tags
    const deletedTags = await db
      .delete(tags)
      .where(
        and(
          eq(tags.organizationId, orgId),
          eq(tags.externalSource, "helpscout")
        )
      )
      .returning({ id: tags.id });

    // 5. Purge imported Help Scout teams (cascades to team_members)
    const deletedTeams = await db
      .delete(teams)
      .where(
        and(
          eq(teams.organizationId, orgId),
          eq(teams.externalSource, "helpscout")
        )
      )
      .returning({ id: teams.id });

    // 6. Purge imported Help Scout custom fields
    const deletedFields = await db
      .delete(customFields)
      .where(
        and(
          eq(customFields.organizationId, orgId),
          eq(customFields.externalSource, "helpscout")
        )
      )
      .returning({ id: customFields.id });

    return NextResponse.json({
      ok: true,
      purgedCount: count,
      purgedCustomers: deletedCustomers.length,
      purgedCompanies: deletedCompanies.length,
      purgedTags: deletedTags.length,
      purgedTeams: deletedTeams.length,
      purgedCustomFields: deletedFields.length,
      message: `Successfully purged ${count} conversation(s), ${deletedCustomers.length} contact(s), ${deletedCompanies.length} company(ies), ${deletedTags.length} tag(s), ${deletedTeams.length} team(s), and ${deletedFields.length} custom field(s).`,
    });
  } catch (error: any) {
    console.error("[HelpScout Purge POST] Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

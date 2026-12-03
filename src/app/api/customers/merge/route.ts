import { NextRequest, NextResponse } from "next/server";
import { and, count, eq, inArray } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  conversations,
  customerEmails,
  customerMergeLogs,
  customerNotes,
  customers,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { hasPermission } from "@/lib/permissions";

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const canManage = await hasPermission(session.userId, orgId, "customers.manage");
    if (!canManage) {
      return NextResponse.json(
        { error: "Forbidden: customers.manage permission required." },
        { status: 403 }
      );
    }
    const db = getTenantDb(orgId);
    const body = await request.json();

    const targetCustomerId = String(body.targetCustomerId || "").trim();
    const sourceCustomerId = String(body.sourceCustomerId || "").trim();

    if (!targetCustomerId || !sourceCustomerId) {
      return NextResponse.json(
        { error: "targetCustomerId and sourceCustomerId are both required." },
        { status: 400 }
      );
    }

    if (targetCustomerId === sourceCustomerId) {
      return NextResponse.json(
        { error: "Cannot merge a customer into itself." },
        { status: 400 }
      );
    }

    // Execute atomic merge transaction
    const result = await db.transaction(async (tx) => {
      // 1. Fetch both customers
      const [target] = await tx
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.id, targetCustomerId),
            eq(customers.organizationId, orgId)
          )
        )
        .limit(1);

      const [source] = await tx
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.id, sourceCustomerId),
            eq(customers.organizationId, orgId)
          )
        )
        .limit(1);

      if (!target || !source) {
        throw new Error("One or both customer profiles could not be found.");
      }

      // 2. Reassign all conversations from source to target
      await tx
        .update(conversations)
        .set({ customerId: target.id })
        .where(
          and(
            eq(conversations.organizationId, orgId),
            eq(conversations.customerId, source.id)
          )
        );

      // 3. Move linked emails (set as secondary)
      // Check existing target emails to prevent duplicate key violations
      const existingTargetEmails = await tx
        .select({ email: customerEmails.email })
        .from(customerEmails)
        .where(
          and(
            eq(customerEmails.organizationId, orgId),
            eq(customerEmails.customerId, target.id)
          )
        );
      const existingEmailSet = new Set(existingTargetEmails.map((e) => e.email.toLowerCase()));

      const sourceEmails = await tx
        .select()
        .from(customerEmails)
        .where(
          and(
            eq(customerEmails.organizationId, orgId),
            eq(customerEmails.customerId, source.id)
          )
        );

      for (const se of sourceEmails) {
        if (!existingEmailSet.has(se.email.toLowerCase())) {
          await tx
            .update(customerEmails)
            .set({
              customerId: target.id,
              isPrimary: false,
            })
            .where(eq(customerEmails.id, se.id));
          existingEmailSet.add(se.email.toLowerCase());
        } else {
          // If already on target, delete the duplicate link
          await tx
            .delete(customerEmails)
            .where(eq(customerEmails.id, se.id));
        }
      }

      // Also ensure source primaryEmail is added to target if not already present
      if (!existingEmailSet.has(source.primaryEmail.toLowerCase())) {
        await tx.insert(customerEmails).values({
          organizationId: orgId,
          customerId: target.id,
          email: source.primaryEmail,
          isPrimary: false,
          isVerified: true,
        });
      }

      // 4. Move customer notes
      await tx
        .update(customerNotes)
        .set({ customerId: target.id })
        .where(
          and(
            eq(customerNotes.organizationId, orgId),
            eq(customerNotes.customerId, source.id)
          )
        );

      // 5. Recalculate conversation counts on target customer
      const [totalRow] = await tx
        .select({ value: count() })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            eq(conversations.customerId, target.id)
          )
        );

      const [openRow] = await tx
        .select({ value: count() })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            eq(conversations.customerId, target.id),
            eq(conversations.status, "open")
          )
        );

      const [closedRow] = await tx
        .select({ value: count() })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            eq(conversations.customerId, target.id),
            eq(conversations.status, "closed")
          )
        );

      await tx
        .update(customers)
        .set({
          totalConversationsCount: Number(totalRow?.value || 0),
          openConversationsCount: Number(openRow?.value || 0),
          closedConversationsCount: Number(closedRow?.value || 0),
          updatedAt: new Date(),
        })
        .where(eq(customers.id, target.id));

      // 6. Record audit snapshot in customerMergeLogs
      await tx.insert(customerMergeLogs).values({
        organizationId: orgId,
        targetCustomerId: target.id,
        mergedCustomerId: source.id,
        mergedCustomerSnapshot: {
          id: source.id,
          fullName: source.fullName,
          primaryEmail: source.primaryEmail,
          companyName: source.companyName,
          mergedAt: new Date().toISOString(),
        },
        mergedByUserId: session.userId,
      });

      // 7. Delete source customer
      await tx
        .delete(customers)
        .where(eq(customers.id, source.id));

      return { targetId: target.id, mergedName: source.fullName };
    });

    return NextResponse.json({ ok: true, merged: result });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to merge customer profiles.",
      },
      { status: 500 }
    );
  }
}


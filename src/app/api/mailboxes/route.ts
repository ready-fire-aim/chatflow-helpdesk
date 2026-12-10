import { NextRequest, NextResponse } from "next/server";
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  conversations,
  gmailWatchStates,
  mailboxConnections,
  mailboxPermissions,
  mailboxSyncStates,
  mailboxes,
  organizations,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { getUserPermittedMailboxIds, hasPermission } from "@/lib/permissions";
import { recordAuditLog } from "@/lib/audit";
import { emitDomainEvent } from "@/lib/events/outbox";

const DEFAULT_ORG_ID = "11111111-1111-4111-8111-111111111111";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.organizationId || !session?.userId) {
      return NextResponse.json({ mailboxes: [] });
    }
    const requestedOrgId = request.nextUrl.searchParams.get("organizationId");
    const orgId = requestedOrgId || session.organizationId;
    const userId = session.userId;

    if (requestedOrgId && requestedOrgId !== session.organizationId) {
      const canManageTarget = await hasPermission(
        userId,
        requestedOrgId,
        "team.manage"
      );
      if (!canManageTarget) {
        return NextResponse.json(
          { error: "Forbidden: insufficient permissions for target organization." },
          { status: 403 }
        );
      }
    }

    const db = getTenantDb(orgId);

    const permittedIds = await getUserPermittedMailboxIds(userId, orgId);

    const conditions = [
      eq(mailboxes.organizationId, orgId),
      eq(mailboxes.isActive, true),
    ];

    if (permittedIds !== null) {
      if (permittedIds.length === 0) {
        return NextResponse.json({ mailboxes: [] });
      }
      conditions.push(inArray(mailboxes.id, permittedIds));
    }

    const rows = await db
      .select({
        id: mailboxes.id,
        organizationId: mailboxes.organizationId,
        name: mailboxes.name,
        email: mailboxes.email,
        purpose: mailboxes.purpose,
        defaultTeamId: mailboxes.defaultTeamId,
        businessHoursId: mailboxes.businessHoursId,
        defaultSlaPolicyId: mailboxes.defaultSlaPolicyId,
        fromNameMode: mailboxes.fromNameMode,
        fromNameCustom: mailboxes.fromNameCustom,
        defaultReplyStatus: mailboxes.defaultReplyStatus,
        defaultAssigneeMode: mailboxes.defaultAssigneeMode,
        autoBcc: mailboxes.autoBcc,
        aliases: mailboxes.aliases,
        autoReplyEnabled: mailboxes.autoReplyEnabled,
        signatureHtml: mailboxes.signatureHtml,
        signaturePrecedence: mailboxes.signaturePrecedence,
        isActive: mailboxes.isActive,
        createdAt: mailboxes.createdAt,
        connectionStatus: mailboxConnections.status,
        provider: mailboxConnections.provider,
        googleEmail: mailboxConnections.googleEmail,
        lastConnectionError: mailboxConnections.lastError,
        tokenExpiresAt: mailboxConnections.tokenExpiresAt,
        lastSuccessfulSyncAt: mailboxSyncStates.lastSuccessfulSyncAt,
        syncStatus: mailboxSyncStates.syncStatus,
        lastSyncError: mailboxSyncStates.lastSyncError,
        syncProgress: mailboxSyncStates.syncProgress,
        watchExpirationAt: gmailWatchStates.expirationAt,
      })
      .from(mailboxes)
      .leftJoin(
        mailboxConnections,
        eq(mailboxes.id, mailboxConnections.mailboxId)
      )
      .leftJoin(
        mailboxSyncStates,
        eq(mailboxes.id, mailboxSyncStates.mailboxId)
      )
      .leftJoin(
        gmailWatchStates,
        eq(mailboxes.id, gmailWatchStates.mailboxId)
      )
      .where(and(...conditions));

    // Calculate live unassigned open conversation count across all mailboxes in 1 GROUP BY query
    const mailboxIds = rows.map((r) => r.id);
    const unassignedCountMap = new Map<string, number>();

    if (mailboxIds.length > 0) {
      const groupedCounts = await db
        .select({
          mailboxId: conversations.mailboxId,
          value: count(),
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            inArray(conversations.mailboxId, mailboxIds),
            eq(conversations.status, "open"),
            eq(conversations.state, "published"),
            isNull(conversations.assignedUserId),
            sql`(${conversations.lastReplyFrom} IS NULL OR ${conversations.lastReplyFrom} != 'user')`
          )
        )
        .groupBy(conversations.mailboxId);

      for (const row of groupedCounts) {
        unassignedCountMap.set(row.mailboxId, Number(row.value || 0));
      }
    }

    const enriched = rows.map((mb) => {
      let lastSyncFormatted = "Just now";
      if (mb.lastSuccessfulSyncAt) {
        const diffSec = Math.max(
          0,
          Math.floor((Date.now() - mb.lastSuccessfulSyncAt.getTime()) / 1000)
        );
        if (diffSec < 60) lastSyncFormatted = "Just now";
        else if (diffSec < 3600)
          lastSyncFormatted = `${Math.floor(diffSec / 60)}m ago`;
        else if (diffSec < 86400)
          lastSyncFormatted = `${Math.floor(diffSec / 3600)}h ago`;
        else lastSyncFormatted = mb.lastSuccessfulSyncAt.toLocaleDateString();
      }

      let watchExpiresInDays = 7;
      if (mb.watchExpirationAt) {
        const diffDays = Math.ceil(
          (mb.watchExpirationAt.getTime() - Date.now()) / (1000 * 3600 * 24)
        );
        watchExpiresInDays = Math.max(0, diffDays);
      }

      return {
        id: mb.id,
        organizationId: mb.organizationId,
        name: mb.name,
        email: mb.email,
        purpose: mb.purpose || "General support",
        status:
          mb.syncStatus === "error"
            ? "sync_issue"
            : mb.connectionStatus || "pending_setup",
        syncStatus: mb.syncStatus || "idle",
        syncProgress: mb.syncProgress || null,
        provider: mb.provider || "gmail_oauth",
        googleEmail: mb.googleEmail || mb.email,
        lastSyncAt: lastSyncFormatted,
        lastSyncError: mb.lastSyncError || mb.lastConnectionError || null,
        watchExpiresInDays,
        unassignedCount: unassignedCountMap.get(mb.id) || 0,
        signatureHtml: mb.signatureHtml,
        signaturePrecedence: mb.signaturePrecedence,
        autoReplyEnabled: mb.autoReplyEnabled,
        defaultTeamId: mb.defaultTeamId,
        businessHoursId: mb.businessHoursId,
        defaultSlaPolicyId: mb.defaultSlaPolicyId,
        fromNameMode: mb.fromNameMode,
        defaultReplyStatus: mb.defaultReplyStatus,
        defaultAssigneeMode: mb.defaultAssigneeMode,
        autoBcc: mb.autoBcc,
        aliases: mb.aliases || [],
      };
    });

    return NextResponse.json({ mailboxes: enriched });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to fetch mailboxes",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId || !session?.organizationId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgId = session.organizationId;
    const userId = session.userId;
    const db = getTenantDb(orgId);

    // Only Administrators or users with mailboxes.manage permission can connect new mailboxes
    const isAdmin =
      session?.role?.toLowerCase() === "administrator" ||
      session?.roleSlug === "admin";
    const canManageMailboxes =
      isAdmin || (await hasPermission(userId, orgId, "mailboxes.manage"));

    if (!canManageMailboxes) {
      return NextResponse.json(
        { error: "Forbidden: mailboxes.manage permission or Administrator role required." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const name = String(body.name || "").trim();
    const email = String(body.email || "")
      .trim()
      .toLowerCase();
    const purpose = String(body.purpose || "General Support").trim();
    const defaultTeamId = body.defaultTeamId ? String(body.defaultTeamId) : null;
    const fromNameMode = body.fromNameMode ? String(body.fromNameMode) : "mailbox";
    const allowedProviders = new Set([
      "gmail_oauth",
      "workspace_delegation",
      "outlook_oauth",
      "zoho_oauth",
      "imap_smtp",
    ]);
    const requestedProvider = String(body.provider || "gmail_oauth").trim();
    const provider = allowedProviders.has(requestedProvider)
      ? requestedProvider
      : "gmail_oauth";

    if (!name || !email) {
      return NextResponse.json(
        { error: "Mailbox name and email address are required." },
        { status: 400 }
      );
    }

    // Check mailbox limit for tenant
    const [org] = await db
      .select({ maxMailboxes: organizations.maxMailboxes })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const [currentCountRow] = await db
      .select({ value: count() })
      .from(mailboxes)
      .where(
        and(eq(mailboxes.organizationId, orgId), eq(mailboxes.isActive, true))
      );

    const currentCount = Number(currentCountRow?.value || 0);
    const maxMailboxes = org?.maxMailboxes ?? 10;

    if (currentCount >= maxMailboxes) {
      return NextResponse.json(
        {
          error: `Mailbox limit reached (${currentCount}/${maxMailboxes}). Upgrade your organization limit in settings to connect more mailboxes.`,
        },
        { status: 403 }
      );
    }

    // Check duplicate email in this organization
    const existing = await db
      .select()
      .from(mailboxes)
      .where(
        and(eq(mailboxes.organizationId, orgId), eq(mailboxes.email, email))
      )
      .limit(1);

    if (existing.length > 0) {
      if (existing[0].isActive) {
        return NextResponse.json(
          {
            error: `A mailbox with email ${email} already exists in this workspace.`,
          },
          { status: 400 }
        );
      }

      // Reactivate previously disconnected mailbox while preserving its historical threads
      const [reactivated] = await db
        .update(mailboxes)
        .set({
          name,
          purpose,
          defaultTeamId,
          fromNameMode,
          isActive: true,
          updatedAt: new Date(),
        })
        .where(eq(mailboxes.id, existing[0].id))
        .returning();

      await db
        .insert(mailboxConnections)
        .values({
          organizationId: orgId,
          mailboxId: reactivated.id,
          googleEmail: email,
          provider,
          status: "pending_setup",
          connectedByUserId: userId,
        })
        .onConflictDoUpdate({
          target: mailboxConnections.mailboxId,
          set: {
            googleEmail: email,
            provider,
            status: "pending_setup",
            connectedByUserId: userId,
            updatedAt: new Date(),
          },
        });

      await db
        .insert(mailboxPermissions)
        .values({
          organizationId: orgId,
          mailboxId: reactivated.id,
          userId: userId,
          canView: true,
          canReply: true,
          canAssign: true,
          canManageSettings: true,
        })
        .onConflictDoNothing();

      await recordAuditLog({
        organizationId: orgId,
        actorUserId: userId,
        action: "mailbox.reconnected",
        entityType: "mailbox",
        entityId: reactivated.id,
        metadata: {
          name: reactivated.name,
          email: reactivated.email,
          purpose: reactivated.purpose,
        },
      });

      await emitDomainEvent(db, {
        organizationId: orgId,
        eventType: "mailbox.created",
        mailboxId: reactivated.id,
        payload: {
          mailboxId: reactivated.id,
          name: reactivated.name,
          email: reactivated.email,
        },
      });

      return NextResponse.json({
        ok: true,
        mailbox: {
          id: reactivated.id,
          name: reactivated.name,
          email: reactivated.email,
          purpose: reactivated.purpose,
          status: "pending_setup",
          unassignedCount: 0,
        },
      });
    }

    // Create mailbox record
    const [newMailbox] = await db
      .insert(mailboxes)
      .values({
        organizationId: orgId,
        name,
        email,
        purpose,
        defaultTeamId,
        defaultReplyStatus: "pending",
        fromNameMode,
        signatureHtml: `<p>--<br><strong>${name} Team</strong><br>${email}</p>`,
      })
      .returning();

    // Start in pending_setup until OAuth callback completes
    await db
      .insert(mailboxConnections)
      .values({
        organizationId: orgId,
        mailboxId: newMailbox.id,
        googleEmail: email,
        provider,
        status: "pending_setup",
        connectedByUserId: userId,
      })
      .onConflictDoNothing();

    // Grant full permissions to creator
    await db
      .insert(mailboxPermissions)
      .values({
        organizationId: orgId,
        mailboxId: newMailbox.id,
        userId: userId,
        canView: true,
        canReply: true,
        canAssign: true,
        canManageSettings: true,
      })
      .onConflictDoNothing();

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: userId,
      action: "mailbox.created",
      entityType: "mailbox",
      entityId: newMailbox.id,
      metadata: {
        name: newMailbox.name,
        email: newMailbox.email,
        purpose: newMailbox.purpose,
      },
    });

    await emitDomainEvent(db, {
      organizationId: orgId,
      eventType: "mailbox.created",
      mailboxId: newMailbox.id,
      payload: {
        mailboxId: newMailbox.id,
        name: newMailbox.name,
        email: newMailbox.email,
      },
    });

    return NextResponse.json({
      ok: true,
      mailbox: {
        id: newMailbox.id,
        name: newMailbox.name,
        email: newMailbox.email,
        purpose: newMailbox.purpose,
        status: "pending_setup",
        unassignedCount: 0,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create mailbox",
      },
      { status: 500 }
    );
  }
}


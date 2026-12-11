import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import { conversations, migrationJobs } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { getHelpScoutAccessToken } from "@/lib/migration/helpscout/client";
import { loadOrgMemberEmailLookup } from "@/lib/migration/helpscout/member-matcher";
import { isHelpScoutImportRunning } from "@/lib/migration/helpscout/background-runner";
import {
  cancelActiveHelpScoutRelink,
  isHelpScoutRelinkRunning,
  nudgeHelpScoutRelinkIfPending,
  startBackgroundHelpScoutRelink,
} from "@/lib/migration/helpscout/relink-runner";

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId =
      session.organizationId || "11111111-1111-4111-8111-111111111111";
    const tenantDb = getTenantDb(orgId);

    const [[latestJob], [unassignedRow], memberLookup] = await Promise.all([
      publicDb
        .select()
        .from(migrationJobs)
        .where(
          and(
            eq(migrationJobs.organizationId, orgId),
            eq(migrationJobs.sourcePlatform, "helpscout"),
            eq(migrationJobs.mode, "relink")
          )
        )
        .orderBy(desc(migrationJobs.createdAt))
        .limit(1),
      tenantDb
        .select({ count: sql<number>`COUNT(*)` })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            eq(conversations.externalSource, "helpscout"),
            isNull(conversations.assignedUserId),
            inArray(conversations.status, ["open", "pending"])
          )
        ),
      loadOrgMemberEmailLookup(orgId),
    ]);

    const stats = {
      unassignedImportedCount: Number(unassignedRow?.count || 0),
      activeMembersCount: memberLookup.membersByEmail.size,
      pendingInvitesCount: memberLookup.pendingInviteEmails.size,
    };

    if (!latestJob) {
      return NextResponse.json({ job: null, stats });
    }

    if (latestJob.status === "running") {
      const stillActive = await isHelpScoutRelinkRunning(orgId);
      if (stillActive) {
        await nudgeHelpScoutRelinkIfPending(orgId);
        return NextResponse.json({ job: latestJob, stats });
      }

      const updatedProgress = {
        mailboxesImported: latestJob.progress?.mailboxesImported || 0,
        customersImported: latestJob.progress?.customersImported || 0,
        conversationsImported: latestJob.progress?.conversationsImported || 0,
        messagesImported: latestJob.progress?.messagesImported || 0,
        kbArticlesImported: latestJob.progress?.kbArticlesImported || 0,
        ...latestJob.progress,
        phase: "paused",
        message:
          "Background re-link was interrupted. Click Re-link Team Assignments to run again safely.",
      };

      const [pausedJob] = await publicDb
        .update(migrationJobs)
        .set({
          status: "paused",
          completedAt: new Date(),
          updatedAt: new Date(),
          progress: updatedProgress,
        })
        .where(eq(migrationJobs.id, latestJob.id))
        .returning();

      return NextResponse.json({
        job:
          pausedJob || {
            ...latestJob,
            status: "paused",
            progress: updatedProgress,
          },
        stats,
      });
    }

    return NextResponse.json({ job: latestJob, stats });
  } catch (error: any) {
    console.error("[HelpScout Relink Status API] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to fetch re-link status." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId =
      session.organizationId || "11111111-1111-4111-8111-111111111111";

    const body = await request.json().catch(() => ({}));
    const {
      appId,
      appSecret,
      hsMailboxIds,
      syncMissingTags = false,
      overwriteExistingAssignees = false,
    } = body as {
      appId?: string;
      appSecret?: string;
      hsMailboxIds?: string[];
      syncMissingTags?: boolean;
      overwriteExistingAssignees?: boolean;
    };

    if (!appId?.trim() || !appSecret?.trim()) {
      return NextResponse.json(
        { error: "Help Scout App ID and App Secret are required." },
        { status: 400 }
      );
    }

    if (await isHelpScoutImportRunning(orgId)) {
      return NextResponse.json(
        {
          error:
            "A Help Scout import is currently running. Wait for it to finish before re-linking team assignments.",
        },
        { status: 409 }
      );
    }

    if (await isHelpScoutRelinkRunning(orgId)) {
      const [runningJob] = await publicDb
        .select()
        .from(migrationJobs)
        .where(
          and(
            eq(migrationJobs.organizationId, orgId),
            eq(migrationJobs.sourcePlatform, "helpscout"),
            eq(migrationJobs.mode, "relink"),
            eq(migrationJobs.status, "running")
          )
        )
        .orderBy(desc(migrationJobs.createdAt))
        .limit(1);
      if (runningJob) {
        await nudgeHelpScoutRelinkIfPending(orgId);
        return NextResponse.json(
          { job: runningJob, alreadyRunning: true },
          { status: 202 }
        );
      }
    }

    await getHelpScoutAccessToken(appId.trim(), appSecret.trim());

    // Pause any stale orphaned running relink rows
    await publicDb
      .update(migrationJobs)
      .set({
        status: "paused",
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(migrationJobs.organizationId, orgId),
          eq(migrationJobs.sourcePlatform, "helpscout"),
          eq(migrationJobs.mode, "relink"),
          eq(migrationJobs.status, "running")
        )
      );

    const [createdJob] = await publicDb
      .insert(migrationJobs)
      .values({
        organizationId: orgId,
        sourcePlatform: "helpscout",
        mode: "relink",
        status: "running",
        startedByUserId: session.userId,
        startedAt: new Date(),
        progress: {
          mailboxesImported: 0,
          customersImported: 0,
          conversationsImported: 0,
          messagesImported: 0,
          kbArticlesImported: 0,
          percent: 2,
          phase: "matching_team",
          scope: "relink",
          message: "Starting background team assignment re-link...",
          processedConversations: 0,
          totalConversations: 0,
          assignedConversationsCount: 0,
          matchedTeamMembersCount: 0,
          mentionsLinkedCount: 0,
          messagesAttributedCount: 0,
          tagsLinkedCount: 0,
          tagsImported: 0,
          syncMissingTags: Boolean(syncMissingTags),
          overwriteExistingAssignees: Boolean(overwriteExistingAssignees),
        },
        errorLog: [],
      })
      .returning();

    await startBackgroundHelpScoutRelink({
      jobId: createdJob.id,
      orgId,
      userId: session.userId,
      appId: appId.trim(),
      appSecret: appSecret.trim(),
      hsMailboxIds: Array.isArray(hsMailboxIds) ? hsMailboxIds : undefined,
      syncMissingTags: Boolean(syncMissingTags),
      overwriteExistingAssignees: Boolean(overwriteExistingAssignees),
    });

    return NextResponse.json({ job: createdJob }, { status: 202 });
  } catch (error: any) {
    console.error("[HelpScout Relink API] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to start team assignment re-link." },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId =
      session.organizationId || "11111111-1111-4111-8111-111111111111";

    const cancelled = await cancelActiveHelpScoutRelink(orgId);

    return NextResponse.json({
      ok: true,
      cancelling: cancelled,
    });
  } catch (error: any) {
    console.error("[HelpScout Relink Cancel API] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to pause team assignment re-link." },
      { status: 500 }
    );
  }
}

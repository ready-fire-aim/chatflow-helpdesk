import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import { mailboxes, migrationJobs } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { getHelpScoutAccessToken } from "@/lib/migration/helpscout/client";
import {
  cancelActiveHelpScoutImport,
  isHelpScoutImportRunning,
  nudgeHelpScoutImportIfPending,
  startBackgroundHelpScoutImport,
} from "@/lib/migration/helpscout/background-runner";
import { isHelpScoutRelinkRunning } from "@/lib/migration/helpscout/relink-runner";

export async function GET() {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId =
      session.organizationId || "11111111-1111-4111-8111-111111111111";

    const [latestJob] = await publicDb
      .select()
      .from(migrationJobs)
      .where(
        and(
          eq(migrationJobs.organizationId, orgId),
          eq(migrationJobs.sourcePlatform, "helpscout"),
          inArray(migrationJobs.mode, ["full", "delta"])
        )
      )
      .orderBy(desc(migrationJobs.createdAt))
      .limit(1);

    if (!latestJob) {
      return NextResponse.json({ job: null });
    }

    if (latestJob.status === "running") {
      const stillActive = await isHelpScoutImportRunning(orgId);
      if (stillActive) {
        await nudgeHelpScoutImportIfPending(orgId);
      } else {
        const updatedProgress = {
          mailboxesImported: latestJob.progress?.mailboxesImported || 0,
          customersImported: latestJob.progress?.customersImported || 0,
          conversationsImported: latestJob.progress?.conversationsImported || 0,
          messagesImported: latestJob.progress?.messagesImported || 0,
          kbArticlesImported: latestJob.progress?.kbArticlesImported || 0,
          ...latestJob.progress,
          phase: "paused",
          message:
            "Background import was interrupted. Click Import into Database to resume safely without duplicates.",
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
          job: pausedJob || {
            ...latestJob,
            status: "paused",
            progress: updatedProgress,
          },
        });
      }
    }

    return NextResponse.json({ job: latestJob });
  } catch (error: any) {
    console.error("[HelpScout Import Status API] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to fetch import status." },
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
    const db = getTenantDb(orgId);

    const body = await request.json();
    const {
      appId,
      appSecret,
      destinationMailboxId,
      mailboxMappings,
      scope = "7days",
    } = body as {
      appId: string;
      appSecret: string;
      destinationMailboxId?: string;
      mailboxMappings?: Record<string, string>;
      scope?: "7days" | "all";
    };

    if (!appId || !appSecret) {
      return NextResponse.json(
        { error: "Help Scout App ID and App Secret are required." },
        { status: 400 }
      );
    }

    // Prevent concurrent relink or duplicate concurrent imports for the same workspace
    if (await isHelpScoutRelinkRunning(orgId)) {
      return NextResponse.json(
        {
          error:
            "A Help Scout team assignment re-link is currently running. Wait for it to finish before starting an import.",
        },
        { status: 409 }
      );
    }

    if (await isHelpScoutImportRunning(orgId)) {
      const [runningJob] = await publicDb
        .select()
        .from(migrationJobs)
        .where(
          and(
            eq(migrationJobs.organizationId, orgId),
            eq(migrationJobs.sourcePlatform, "helpscout"),
            inArray(migrationJobs.mode, ["full", "delta"]),
            eq(migrationJobs.status, "running")
          )
        )
        .orderBy(desc(migrationJobs.createdAt))
        .limit(1);
      if (runningJob) {
        await nudgeHelpScoutImportIfPending(orgId);
        return NextResponse.json(
          { job: runningJob, alreadyRunning: true },
          { status: 202 }
        );
      }
    }

    // Resolve per-mailbox mappings (Help Scout mailboxId -> HelpDesk mailboxId)
    const rawMappingEntries = Object.entries(mailboxMappings || {}).filter(
      ([hsId, localId]) => Boolean(hsId?.trim() && localId?.trim())
    );

    const orgMailboxes = await db
      .select({ id: mailboxes.id, name: mailboxes.name })
      .from(mailboxes)
      .where(eq(mailboxes.organizationId, orgId));
    const orgMailboxNameById = new Map(orgMailboxes.map((m) => [m.id, m.name]));

    const resolvedMailboxPairs: Array<{
      hsMailboxId: string;
      localMailboxId: string;
      localMailboxName: string;
    }> = [];
    let legacyFallbackMailbox: { id: string; name: string } | undefined;

    if (rawMappingEntries.length > 0) {
      for (const [hsId, localId] of rawMappingEntries) {
        const localName = orgMailboxNameById.get(localId);
        if (!localName) {
          return NextResponse.json(
            {
              error: `Invalid destination mailbox mapping selected for Help Scout mailbox ${hsId}.`,
            },
            { status: 400 }
          );
        }
        resolvedMailboxPairs.push({
          hsMailboxId: hsId.trim(),
          localMailboxId: localId.trim(),
          localMailboxName: localName,
        });
      }
    } else if (
      destinationMailboxId &&
      orgMailboxNameById.has(destinationMailboxId)
    ) {
      legacyFallbackMailbox = {
        id: destinationMailboxId,
        name: orgMailboxNameById.get(destinationMailboxId)!,
      };
    } else if (!mailboxMappings && orgMailboxes.length > 0) {
      legacyFallbackMailbox = {
        id: orgMailboxes[0].id,
        name: orgMailboxes[0].name,
      };
    }

    if (resolvedMailboxPairs.length === 0 && !legacyFallbackMailbox) {
      return NextResponse.json(
        {
          error:
            "Please map at least one Help Scout mailbox to a HelpDesk mailbox (or create a mailbox first).",
        },
        { status: 400 }
      );
    }

    // Verify credentials cleanly before creating the background job
    await getHelpScoutAccessToken(appId, appSecret);

    // Pause any stale orphaned running rows from previous interrupted runs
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
          inArray(migrationJobs.mode, ["full", "delta"]),
          eq(migrationJobs.status, "running")
        )
      );

    const [createdJob] = await publicDb
      .insert(migrationJobs)
      .values({
        organizationId: orgId,
        sourcePlatform: "helpscout",
        mode: scope === "7days" ? "delta" : "full",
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
          phase: "initializing",
          scope,
          message: "Starting background import job...",
          processedConversations: 0,
          totalConversations: 0,
          notesImported: 0,
          attachmentsImported: 0,
          companiesImported: 0,
          tagsImported: 0,
        },
        errorLog: [],
      })
      .returning();

    await startBackgroundHelpScoutImport({
      jobId: createdJob.id,
      orgId,
      appId,
      appSecret,
      scope,
      resolvedMailboxPairs,
      legacyFallbackMailbox,
    });

    return NextResponse.json({ job: createdJob }, { status: 202 });
  } catch (error: any) {
    console.error("[HelpScout Import API] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to start Help Scout import." },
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

    const cancelled = await cancelActiveHelpScoutImport(orgId);

    return NextResponse.json({
      ok: true,
      cancelling: cancelled,
    });
  } catch (error: any) {
    console.error("[HelpScout Import Cancel API] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to pause Help Scout import." },
      { status: 500 }
    );
  }
}

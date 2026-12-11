import { and, asc, eq, lte } from "drizzle-orm";
import { db } from "@/db";
import { backgroundJobs } from "@/db/schema";
import { getCfExecutionContext } from "@/cloudflare/env";
import { QUEUE_NAMES, type QueueName } from "./queues";

export interface SendOptions {
  startAfter?: number | string | Date;
  retryLimit?: number;
  singletonKey?: string;
  [key: string]: unknown;
}

export interface TenantJobData {
  organizationId: string;
  [key: string]: unknown;
}

function resolveRunAt(startAfter?: number | string | Date): Date {
  if (!startAfter) return new Date();
  if (startAfter instanceof Date) return startAfter;
  if (typeof startAfter === "number") {
    return new Date(Date.now() + startAfter * 1000);
  }
  const parsed = Date.parse(startAfter);
  return Number.isNaN(parsed) ? new Date() : new Date(parsed);
}

/**
 * Executes a single queued job payload inline by dynamically loading the matching worker processor.
 */
export async function executeQueuedJob(
  queueName: string,
  payload: Record<string, unknown>
): Promise<void> {
  switch (queueName) {
    case QUEUE_NAMES.EMAIL_OUTBOUND: {
      const { processOutboundEmailJob } = await import("./email-outbound");
      await processOutboundEmailJob(payload as never);
      return;
    }
    case QUEUE_NAMES.AUTOMATION_EVALUATE: {
      const { processAutomationJob } = await import("./automation");
      await processAutomationJob(payload as never);
      return;
    }
    case QUEUE_NAMES.SLA_MONITOR: {
      const { processSlaMonitorJob } = await import("./sla");
      await processSlaMonitorJob(payload as never);
      return;
    }
    case QUEUE_NAMES.NOTIFICATIONS_DISPATCH: {
      const { processNotificationDispatchJob } = await import("./notifications");
      await processNotificationDispatchJob(payload as never);
      return;
    }
    case QUEUE_NAMES.GMAIL_SYNC: {
      const { processGmailSyncJob } = await import("./gmail-sync");
      await processGmailSyncJob(payload as never);
      return;
    }
    case QUEUE_NAMES.OUTLOOK_SYNC: {
      const { processOutlookSyncJob } = await import("./outlook-sync");
      await processOutlookSyncJob(payload as never);
      return;
    }
    case QUEUE_NAMES.ZOHO_SYNC: {
      const { processZohoSyncJob } = await import("./zoho-sync");
      await processZohoSyncJob(payload as never);
      return;
    }
    case QUEUE_NAMES.MAILBOX_CLEAR_HISTORY: {
      const { processClearHistoryJobStep } = await import(
        "@/lib/mailbox/clear-history-runner"
      );
      await processClearHistoryJobStep(payload as never);
      return;
    }
    case QUEUE_NAMES.MIGRATION_IMPORT: {
      const { processHelpScoutImportStep } = await import(
        "@/lib/migration/helpscout/background-runner"
      );
      await processHelpScoutImportStep(payload as never);
      return;
    }
    case QUEUE_NAMES.MIGRATION_RELINK: {
      const { processHelpScoutRelinkStep } = await import(
        "@/lib/migration/helpscout/relink-runner"
      );
      await processHelpScoutRelinkStep(payload as never);
      return;
    }
    default:
      console.warn(`[d1-queue] Unknown queue '${queueName}', skipping.`);
  }
}

export async function runJobById(jobId: string): Promise<void> {
  const [job] = await db
    .select()
    .from(backgroundJobs)
    .where(eq(backgroundJobs.id, jobId))
    .limit(1);

  if (!job || job.status !== "pending") return;

  await db
    .update(backgroundJobs)
    .set({
      status: "processing",
      attempts: (job.attempts || 0) + 1,
      lockedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(backgroundJobs.id, job.id));

  try {
    await executeQueuedJob(job.queueName, {
      ...(job.payload || {}),
      _jobId: job.id,
    });
    await db
      .update(backgroundJobs)
      .set({
        status: "completed",
        completedAt: new Date(),
        lastError: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(backgroundJobs.id, job.id),
          eq(backgroundJobs.status, "processing")
        )
      );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const nextAttempts = (job.attempts || 0) + 1;
    const exhausted = nextAttempts >= (job.maxAttempts || 3);
    await db
      .update(backgroundJobs)
      .set({
        status: exhausted ? "failed" : "pending",
        runAt: exhausted
          ? job.runAt
          : new Date(Date.now() + nextAttempts * 60_000),
        lastError: message.slice(0, 1000),
        updatedAt: new Date(),
      })
      .where(eq(backgroundJobs.id, job.id));
    console.error(`[d1-queue] Job ${job.id} (${job.queueName}) failed:`, message);
  }
}

/**
 * Drains due pending jobs in D1 (called from Cloudflare Cron Trigger every 2 minutes).
 */
export async function processDueBackgroundJobs(limit = 25): Promise<number> {
  const now = new Date();
  const dueJobs = await db
    .select({ id: backgroundJobs.id })
    .from(backgroundJobs)
    .where(
      and(
        eq(backgroundJobs.status, "pending"),
        lte(backgroundJobs.runAt, now)
      )
    )
    .orderBy(asc(backgroundJobs.runAt))
    .limit(limit);

  for (const j of dueJobs) {
    await runJobById(j.id);
  }
  return dueJobs.length;
}

/**
 * Enqueues a job in D1 `background_jobs`.
 * Non-delayed jobs also run immediately in the background via Cloudflare `ctx.waitUntil()`.
 * Delayed jobs (such as 15-second Undo Send) are drained by the Cron Trigger and can be cancelled.
 */
export async function enqueueTenantJob<T extends TenantJobData>(
  queueName: QueueName | string,
  orgIdOrData: string | T,
  dataOrOptions?: T | Record<string, unknown> | SendOptions,
  maybeOptions?: SendOptions
): Promise<string | null> {
  let payload: T;
  let options: SendOptions | undefined;

  if (typeof orgIdOrData === "string") {
    const rawData = (dataOrOptions || {}) as Record<string, unknown>;
    payload = {
      ...rawData,
      organizationId: orgIdOrData,
    } as T;
    options = maybeOptions;
  } else {
    payload = orgIdOrData;
    options = dataOrOptions as SendOptions | undefined;
  }

  if (!payload?.organizationId) {
    throw new Error(
      `[d1-queue] Refusing to enqueue job to '${queueName}' without a valid organizationId.`
    );
  }

  const runAt = resolveRunAt(options?.startAfter);
  const isDelayed = runAt.getTime() > Date.now() + 1000;

  const [created] = await db
    .insert(backgroundJobs)
    .values({
      queueName: String(queueName),
      organizationId: payload.organizationId,
      payload: payload as Record<string, unknown>,
      status: "pending",
      attempts: 0,
      maxAttempts: options?.retryLimit ? Math.max(1, options.retryLimit) : 3,
      runAt,
    })
    .returning({ id: backgroundJobs.id });

  const jobId = created?.id || null;

  if (jobId && !isDelayed) {
    const cfCtx = getCfExecutionContext();
    const runner = runJobById(jobId).catch((err) => {
      console.error(`[d1-queue] waitUntil error for ${jobId}:`, err);
    });
    if (cfCtx?.waitUntil) {
      cfCtx.waitUntil(runner);
    } else {
      void runner;
    }
  }

  return jobId;
}

/**
 * Cancels a pending delayed background job (e.g., 15-second Undo Send).
 */
export async function cancelTenantJob(
  _queueName: string,
  jobId: string
): Promise<void> {
  await db
    .update(backgroundJobs)
    .set({
      status: "cancelled",
      updatedAt: new Date(),
    })
    .where(
      and(eq(backgroundJobs.id, jobId), eq(backgroundJobs.status, "pending"))
    );
}

// Compatibility stubs for any legacy callers
export async function ensureBossStarted(): Promise<null> {
  return null;
}

export async function startBoss(): Promise<null> {
  return null;
}

export async function stopBoss(): Promise<void> {
  return;
}

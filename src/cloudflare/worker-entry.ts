import {
  runWithCloudflareContext,
  type CloudflareEnv,
  type CloudflareExecutionContext,
} from "./env";
import { listActiveOrganizationIds } from "@/db/tenant-manager";
import { resolvePublicOrigin } from "@/lib/public-origin";
import { processDueBackgroundJobs } from "@/workers/boss";
import { dispatchPendingOutboxEvents } from "@/workers/outbox-dispatcher";
import { reconcileAllActiveMailboxes } from "@/workers/gmail-sync";
import { processSlaMonitorJob } from "@/workers/sla";

// OpenNext builds the Next.js Worker handler into `.open-next/worker.js` at build time.
import openNextHandler from "../../.open-next/worker.js";

const worker = {
  async fetch(
    request: Request,
    env: CloudflareEnv,
    ctx: CloudflareExecutionContext
  ): Promise<Response> {
    return runWithCloudflareContext(env, ctx, async () => {
      resolvePublicOrigin(request);
      return openNextHandler.fetch(request, env, ctx);
    });
  },

  async scheduled(
    _controller: { cron: string; scheduledTime: number },
    env: CloudflareEnv,
    ctx: CloudflareExecutionContext
  ): Promise<void> {
    const work = runWithCloudflareContext(env, ctx, async () => {
      try {
        await dispatchPendingOutboxEvents();
      } catch (err) {
        console.error("[cf-cron] Outbox dispatch error:", err);
      }

      try {
        await processDueBackgroundJobs(25);
      } catch (err) {
        console.error("[cf-cron] Background jobs drain error:", err);
      }

      try {
        await reconcileAllActiveMailboxes();
      } catch (err) {
        console.error("[cf-cron] Mailbox reconciliation error:", err);
      }

      try {
        const orgIds = await listActiveOrganizationIds();
        for (const orgId of orgIds) {
          await processSlaMonitorJob({ organizationId: orgId }).catch((err) => {
            console.error(`[cf-cron] SLA monitor error (${orgId}):`, err);
          });
        }
      } catch (err) {
        console.error("[cf-cron] SLA tenant sweep error:", err);
      }
    });

    if (ctx?.waitUntil) {
      ctx.waitUntil(work);
    } else {
      await work;
    }
  },
};

export default worker;

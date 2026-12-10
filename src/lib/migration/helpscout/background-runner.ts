import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import {
  attachments,
  backgroundJobs,
  conversations,
  conversationTags,
  customerCompanies,
  customerEmails,
  customers,
  messages,
  migrationJobs,
  tags,
} from "@/db/schema";
import { syncOrganizationConversationCounter } from "@/db/transaction";
import { getCfExecutionContext } from "@/cloudflare/env";
import { decryptToken, encryptToken, type EncryptedPayload } from "@/lib/crypto/tokens";
import { buildStorageKey, getStorageAdapter } from "@/lib/storage/adapter";
import {
  getHelpScoutAccessToken,
  helpScoutFetch,
  sleep,
} from "@/lib/migration/helpscout/client";
import {
  buildHelpScoutUserMatcher,
  fetchHelpScoutUsers,
  getRolling7DaysCutoffIso,
  loadOrgMemberEmailLookup,
  type HelpScoutWorkspaceUser,
} from "@/lib/migration/helpscout/member-matcher";
import { QUEUE_NAMES } from "@/workers/queues";
import { runJobById } from "@/workers/boss";

const HS_TAG_COLOR_MAP: Record<string, string> = {
  red: "#ef4444",
  orange: "#f97316",
  yellow: "#eab308",
  green: "#22c55e",
  blue: "#3b82f6",
  purple: "#a855f7",
  pink: "#ec4899",
  grey: "#64748b",
  gray: "#64748b",
  none: "#64748b",
};

const TOKEN_REFRESH_INTERVAL_MS = 40 * 60 * 1000;
const MAX_CONVS_PER_STEP = 10;
const MAX_STEP_MS = 18_000;
const STALE_LOCK_MS = 90_000;

export interface ResolvedMailboxPair {
  hsMailboxId: string;
  localMailboxId: string;
  localMailboxName: string;
}

export interface StartHelpScoutJobParams {
  jobId: string;
  orgId: string;
  appId: string;
  appSecret: string;
  scope: "7days" | "all";
  resolvedMailboxPairs: ResolvedMailboxPair[];
  legacyFallbackMailbox?: { id: string; name: string };
}

interface MailboxPassState {
  hsMailboxId: number;
  filterQuery: string;
  targetMailboxId: string;
  targetMailboxName: string;
  totalPages: number;
  totalElements: number;
  nextPage: number;
  nextConvIndex: number;
}

interface StoredProgressState {
  mailboxesImported: number;
  customersImported: number;
  conversationsImported: number;
  messagesImported: number;
  kbArticlesImported: number;
  lastCursor: string;
  percent: number;
  message: string;
  phase: string;
  processedConversations: number;
  totalConversations: number;
  notesImported: number;
  attachmentsImported: number;
  companiesImported: number;
  tagsImported: number;
  assignedConversationsCount: number;
  matchedTeamMembersCount: number;
  mentionsLinkedCount: number;
  currentPage: number;
  totalPages: number;
  scope: "7days" | "all";
  summaryMessage: string;
  perMailbox: Array<{
    hsMailboxId: number;
    hsMailboxName: string;
    targetMailboxName: string;
    conversationsCount: number;
  }>;
}

interface StoredHelpScoutImportPayload {
  kind: "helpscout_api_import";
  jobId: string;
  orgId: string;
  appId: string;
  encryptedSecret: EncryptedPayload;
  encryptedAccessToken?: EncryptedPayload | null;
  tokenFetchedAt?: number;
  scope: "7days" | "all";
  resolvedMailboxPairs: ResolvedMailboxPair[];
  legacyFallbackMailbox?: { id: string; name: string };
  initialized: boolean;
  hsUsers: HelpScoutWorkspaceUser[];
  passes: MailboxPassState[];
  passIndex: number;
  pagesCompletedSoFar: number;
  errorLog: string[];
  progress: StoredProgressState;
  _jobId?: string;
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 75) || "tag"
  );
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function triggerBackgroundJobRun(jobId: string): void {
  const cfCtx = getCfExecutionContext();
  const runner = runJobById(jobId).catch((err) => {
    console.error(`[HelpScout D1 Runner] Step error for ${jobId}:`, err);
  });
  if (cfCtx?.waitUntil) {
    cfCtx.waitUntil(runner);
  } else {
    void runner;
  }
}

function toDbPayload(
  state: StoredHelpScoutImportPayload
): Record<string, unknown> {
  const clone: Record<string, unknown> = { ...state };
  delete clone._jobId;
  return clone;
}

export async function isHelpScoutImportRunning(orgId: string): Promise<boolean> {
  const activeRows = await publicDb
    .select({
      id: backgroundJobs.id,
      payload: backgroundJobs.payload,
    })
    .from(backgroundJobs)
    .where(
      and(
        eq(backgroundJobs.organizationId, orgId),
        eq(backgroundJobs.queueName, QUEUE_NAMES.MIGRATION_IMPORT),
        inArray(backgroundJobs.status, ["pending", "processing"])
      )
    );

  return activeRows.some((r) => r.payload?.kind === "helpscout_api_import");
}

export async function nudgeHelpScoutImportIfPending(
  orgId: string
): Promise<void> {
  const activeRows = await publicDb
    .select()
    .from(backgroundJobs)
    .where(
      and(
        eq(backgroundJobs.organizationId, orgId),
        eq(backgroundJobs.queueName, QUEUE_NAMES.MIGRATION_IMPORT),
        inArray(backgroundJobs.status, ["pending", "processing"])
      )
    )
    .orderBy(desc(backgroundJobs.createdAt))
    .limit(10);

  const match = activeRows.find(
    (r) => r.payload?.kind === "helpscout_api_import"
  );
  if (!match) return;

  if (match.status === "pending") {
    triggerBackgroundJobRun(match.id);
  } else if (
    match.status === "processing" &&
    match.lockedAt &&
    Date.now() - new Date(match.lockedAt).getTime() > STALE_LOCK_MS
  ) {
    await publicDb
      .update(backgroundJobs)
      .set({
        status: "pending",
        lockedAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(backgroundJobs.id, match.id),
          eq(backgroundJobs.status, "processing")
        )
      );
    triggerBackgroundJobRun(match.id);
  }
}

export async function startBackgroundHelpScoutImport(
  params: StartHelpScoutJobParams
): Promise<string | null> {
  const initialPayload: StoredHelpScoutImportPayload = {
    kind: "helpscout_api_import",
    jobId: params.jobId,
    orgId: params.orgId,
    appId: params.appId,
    encryptedSecret: encryptToken(params.appSecret),
    encryptedAccessToken: null,
    tokenFetchedAt: 0,
    scope: params.scope,
    resolvedMailboxPairs: params.resolvedMailboxPairs,
    legacyFallbackMailbox: params.legacyFallbackMailbox,
    initialized: false,
    hsUsers: [],
    passes: [],
    passIndex: 0,
    pagesCompletedSoFar: 0,
    errorLog: [],
    progress: {
      mailboxesImported: 0,
      customersImported: 0,
      conversationsImported: 0,
      messagesImported: 0,
      kbArticlesImported: 0,
      lastCursor: "",
      percent: 2,
      message: "Authenticating with Help Scout API...",
      phase: "initializing",
      processedConversations: 0,
      totalConversations: 0,
      notesImported: 0,
      attachmentsImported: 0,
      companiesImported: 0,
      tagsImported: 0,
      assignedConversationsCount: 0,
      matchedTeamMembersCount: 0,
      mentionsLinkedCount: 0,
      currentPage: 0,
      totalPages: 0,
      scope: params.scope,
      summaryMessage: "",
      perMailbox: [],
    },
  };

  const [created] = await publicDb
    .insert(backgroundJobs)
    .values({
      queueName: QUEUE_NAMES.MIGRATION_IMPORT,
      organizationId: params.orgId,
      payload: toDbPayload(initialPayload),
      status: "pending",
      attempts: 0,
      maxAttempts: 5,
      runAt: new Date(),
    })
    .returning({ id: backgroundJobs.id });

  if (created?.id) {
    triggerBackgroundJobRun(created.id);
  }

  return created?.id || null;
}

export async function cancelActiveHelpScoutImport(
  orgId: string
): Promise<boolean> {
  const activeBgRows = await publicDb
    .select()
    .from(backgroundJobs)
    .where(
      and(
        eq(backgroundJobs.organizationId, orgId),
        eq(backgroundJobs.queueName, QUEUE_NAMES.MIGRATION_IMPORT),
        inArray(backgroundJobs.status, ["pending", "processing"])
      )
    );

  const matchingBgIds = activeBgRows
    .filter((r) => r.payload?.kind === "helpscout_api_import")
    .map((r) => r.id);

  if (matchingBgIds.length > 0) {
    await publicDb
      .update(backgroundJobs)
      .set({
        status: "cancelled",
        updatedAt: new Date(),
      })
      .where(inArray(backgroundJobs.id, matchingBgIds));
  }

  const runningMigrationJobs = await publicDb
    .select()
    .from(migrationJobs)
    .where(
      and(
        eq(migrationJobs.organizationId, orgId),
        eq(migrationJobs.sourcePlatform, "helpscout"),
        inArray(migrationJobs.mode, ["full", "delta"]),
        eq(migrationJobs.status, "running")
      )
    );

  for (const mj of runningMigrationJobs) {
    const processed = Number(mj.progress?.processedConversations || 0);
    const imported = Number(mj.progress?.conversationsImported || 0);
    await publicDb
      .update(migrationJobs)
      .set({
        status: "paused",
        completedAt: new Date(),
        updatedAt: new Date(),
        progress: {
          mailboxesImported: mj.progress?.mailboxesImported || 0,
          customersImported: mj.progress?.customersImported || 0,
          conversationsImported: mj.progress?.conversationsImported || 0,
          messagesImported: mj.progress?.messagesImported || 0,
          kbArticlesImported: mj.progress?.kbArticlesImported || 0,
          ...mj.progress,
          phase: "paused",
          message: `Import paused after processing ${processed.toLocaleString()} conversations (${imported.toLocaleString()} newly imported). Click "Import into Database" later to resume safely without duplicates.`,
        },
      })
      .where(eq(migrationJobs.id, mj.id));
  }

  const db = getTenantDb(orgId);
  await syncOrganizationConversationCounter(db, orgId).catch(() => {});

  return matchingBgIds.length > 0 || runningMigrationJobs.length > 0;
}

export async function processHelpScoutImportStep(
  rawPayload: Record<string, unknown>
): Promise<void> {
  const stepStartedAt = Date.now();
  const state: StoredHelpScoutImportPayload = {
    ...(rawPayload as unknown as StoredHelpScoutImportPayload),
  };
  const bgJobId = state._jobId ? String(state._jobId) : "";
  const { jobId, orgId, appId, scope, resolvedMailboxPairs, legacyFallbackMailbox } =
    state;
  const db = getTenantDb(orgId);
  const storage = getStorageAdapter();
  const progress = state.progress;
  const errorLog = Array.isArray(state.errorLog) ? [...state.errorLog] : [];

  const pushErrorLog = (msg: string) => {
    if (errorLog.length < 50) {
      errorLog.push(msg);
    }
    state.errorLog = errorLog;
  };

  const perMailboxMap = new Map<
    string,
    {
      hsMailboxId: number;
      hsMailboxName: string;
      targetMailboxName: string;
      conversationsCount: number;
    }
  >();
  for (const mb of progress.perMailbox || []) {
    // Re-key lazily on first conversation; keep existing array entries intact by hsMailboxId
    perMailboxMap.set(String(mb.hsMailboxId), mb);
  }

  const syncPerMailboxProgress = () => {
    progress.perMailbox = Array.from(perMailboxMap.values());
  };

  const persistMigrationJob = async (
    statusOverride?: "running" | "completed" | "failed" | "paused",
    completed = false
  ) => {
    syncPerMailboxProgress();
    const updatePayload: Partial<typeof migrationJobs.$inferInsert> = {
      progress: { ...progress },
      errorLog: [...errorLog],
      updatedAt: new Date(),
    };
    if (statusOverride) {
      updatePayload.status = statusOverride;
    }
    if (completed) {
      updatePayload.completedAt = new Date();
    }
    await publicDb
      .update(migrationJobs)
      .set(updatePayload)
      .where(eq(migrationJobs.id, jobId))
      .catch((dbErr) => {
        console.warn("[HelpScout D1 Runner] Failed to persist migrationJob:", dbErr);
      });
  };

  const persistBackgroundState = async (
    extraFields: Partial<typeof backgroundJobs.$inferInsert> = {}
  ) => {
    if (!bgJobId) return;
    syncPerMailboxProgress();
    await publicDb
      .update(backgroundJobs)
      .set({
        payload: toDbPayload(state),
        updatedAt: new Date(),
        ...extraFields,
      })
      .where(eq(backgroundJobs.id, bgJobId));
  };

  const isPausedByUser = async (): Promise<boolean> => {
    const [mj] = await publicDb
      .select({ status: migrationJobs.status })
      .from(migrationJobs)
      .where(eq(migrationJobs.id, jobId))
      .limit(1);
    return !mj || mj.status !== "running";
  };

  if (await isPausedByUser()) {
    await persistBackgroundState({ status: "cancelled" });
    return;
  }

  const appSecret = decryptToken(
    state.encryptedSecret.cipherText,
    state.encryptedSecret.iv,
    state.encryptedSecret.authTag
  );

  let cachedToken = "";
  if (
    state.encryptedAccessToken &&
    state.tokenFetchedAt &&
    Date.now() - state.tokenFetchedAt < TOKEN_REFRESH_INTERVAL_MS
  ) {
    try {
      cachedToken = decryptToken(
        state.encryptedAccessToken.cipherText,
        state.encryptedAccessToken.iv,
        state.encryptedAccessToken.authTag
      );
    } catch {
      cachedToken = "";
    }
  }

  const ensureFreshToken = async (force = false): Promise<string> => {
    if (
      force ||
      !cachedToken ||
      !state.tokenFetchedAt ||
      Date.now() - state.tokenFetchedAt > TOKEN_REFRESH_INTERVAL_MS
    ) {
      cachedToken = await getHelpScoutAccessToken(appId, appSecret);
      state.encryptedAccessToken = encryptToken(cachedToken);
      state.tokenFetchedAt = Date.now();
    }
    return cachedToken;
  };

  const hsRequest = async <T = any>(path: string): Promise<T> => {
    const activeToken = await ensureFreshToken();
    try {
      return await helpScoutFetch<T>(path, activeToken);
    } catch (err: any) {
      const msg = String(err?.message || err || "");
      if (/\(401\)|unauthorized/i.test(msg)) {
        const refreshedToken = await ensureFreshToken(true);
        return await helpScoutFetch<T>(path, refreshedToken);
      }
      throw err;
    }
  };

  try {
    // =========================================================================
    // PHASE A: One-time Initialization Step (Users, Tags, Page Discovery)
    // =========================================================================
    if (!state.initialized) {
      const activeToken = await ensureFreshToken(true);
      progress.percent = 5;
      progress.phase = "matching_team";
      progress.message =
        "Matching Help Scout agents against your HelpDesk team emails...";
      await persistMigrationJob();

      const [orgMemberLookup, hsUsers] = await Promise.all([
        loadOrgMemberEmailLookup(orgId),
        fetchHelpScoutUsers(activeToken),
      ]);
      const userMatcher = buildHelpScoutUserMatcher(orgMemberLookup, hsUsers);
      progress.matchedTeamMembersCount = userMatcher.matchedMembersCount;
      state.hsUsers = hsUsers;

      if (await isPausedByUser()) {
        await persistBackgroundState({ status: "cancelled" });
        return;
      }

      progress.percent = 10;
      progress.phase = "syncing_tags";
      progress.message = `Matched ${userMatcher.matchedMembersCount} team member(s) by email. Syncing Help Scout tags...`;
      await persistMigrationJob();

      const tagSlugToId = new Map<string, string>();
      const existingLocalTags = await db
        .select({ id: tags.id, slug: tags.slug })
        .from(tags)
        .where(eq(tags.organizationId, orgId));
      for (const t of existingLocalTags) {
        tagSlugToId.set(t.slug, t.id);
      }

      const tagsPage1 = await hsRequest<any>("/tags?page=1").catch(() => ({}));
      const allHsTags: any[] = [...(tagsPage1._embedded?.tags || [])];
      const tagTotalPages = Math.min(20, Number(tagsPage1.page?.totalPages || 1));
      for (let tp = 2; tp <= tagTotalPages; tp++) {
        if (await isPausedByUser()) {
          await persistBackgroundState({ status: "cancelled" });
          return;
        }
        await sleep(60);
        const nextTagPage = await hsRequest<any>(`/tags?page=${tp}`).catch(
          () => ({})
        );
        allHsTags.push(...(nextTagPage._embedded?.tags || []));
      }

      for (const tg of allHsTags) {
        const name = (tg.name || tg.slug || "").trim();
        if (!name) continue;
        const slug = slugify(name);
        const hex = HS_TAG_COLOR_MAP[tg.color || "none"] || "#64748b";
        if (!tagSlugToId.has(slug)) {
          const [inserted] = await db
            .insert(tags)
            .values({
              organizationId: orgId,
              name: name.slice(0, 80),
              slug,
              color: hex,
              externalSource: "helpscout",
              externalId: String(tg.id),
            })
            .onConflictDoNothing()
            .returning({ id: tags.id });
          if (inserted) {
            tagSlugToId.set(slug, inserted.id);
            progress.tagsImported++;
          }
        }
      }

      if (await isPausedByUser()) {
        await persistBackgroundState({ status: "cancelled" });
        return;
      }

      progress.percent = 18;
      progress.phase = "discovering";
      const cutoffIso = getRolling7DaysCutoffIso();

      const rawTargets =
        resolvedMailboxPairs.length > 0
          ? resolvedMailboxPairs.map((p) => ({
              hsMailboxId: Number(p.hsMailboxId) || 0,
              filterQuery:
                scope === "7days"
                  ? `/conversations?mailbox=${encodeURIComponent(p.hsMailboxId)}&status=all&modifiedSince=${encodeURIComponent(cutoffIso)}&pageSize=50`
                  : `/conversations?mailbox=${encodeURIComponent(p.hsMailboxId)}&status=all&pageSize=50`,
              targetMailboxId: p.localMailboxId,
              targetMailboxName: p.localMailboxName,
            }))
          : [
              {
                hsMailboxId: 0,
                filterQuery:
                  scope === "7days"
                    ? `/conversations?status=all&modifiedSince=${encodeURIComponent(cutoffIso)}&pageSize=50`
                    : `/conversations?status=all&pageSize=50`,
                targetMailboxId: legacyFallbackMailbox!.id,
                targetMailboxName: legacyFallbackMailbox!.name,
              },
            ];

      progress.message = `Checking conversation counts across ${rawTargets.length} mapped mailbox(es)...`;
      await persistMigrationJob();

      const passes: MailboxPassState[] = [];
      for (const target of rawTargets) {
        if (await isPausedByUser()) {
          await persistBackgroundState({ status: "cancelled" });
          return;
        }
        const firstPage = await hsRequest<any>(`${target.filterQuery}&page=1`);
        const embeddedConvs = firstPage._embedded?.conversations || [];
        const totalPages = Math.max(1, Number(firstPage.page?.totalPages || 1));
        const totalElements = Number(
          firstPage.page?.totalElements ?? embeddedConvs.length
        );
        passes.push({
          ...target,
          totalPages,
          totalElements,
          nextPage: 1,
          nextConvIndex: 0,
        });
        progress.totalConversations += totalElements;
        progress.totalPages += totalPages;
      }

      state.passes = passes;
      state.passIndex = 0;
      state.pagesCompletedSoFar = 0;
      state.initialized = true;
      progress.phase = "importing";
      progress.percent = 20;
      progress.message = `Ready to import ${progress.totalConversations.toLocaleString()} conversation(s) across ${passes.length} mailbox(es)...`;
      await persistMigrationJob();

      await persistBackgroundState({
        status: "pending",
        runAt: new Date(),
        lockedAt: null,
        attempts: 0,
      });
      return;
    }

    // =========================================================================
    // PHASE B: Bounded Page/Conversation Batch Step
    // =========================================================================
    const orgMemberLookup = await loadOrgMemberEmailLookup(orgId);
    const userMatcher = buildHelpScoutUserMatcher(
      orgMemberLookup,
      state.hsUsers || []
    );

    const tagSlugToId = new Map<string, string>();
    const existingLocalTags = await db
      .select({ id: tags.id, slug: tags.slug })
      .from(tags)
      .where(eq(tags.organizationId, orgId));
    for (const t of existingLocalTags) {
      tagSlugToId.set(t.slug, t.id);
    }

    const companyByExtId = new Map<string, { id: string; name: string }>();
    const companyByDomain = new Map<string, { id: string; name: string }>();
    const customerByEmail = new Map<string, string>();

    const existingCompanies = await db
      .select({
        id: customerCompanies.id,
        name: customerCompanies.name,
        domain: customerCompanies.domain,
        externalId: customerCompanies.externalId,
      })
      .from(customerCompanies)
      .where(eq(customerCompanies.organizationId, orgId));
    for (const comp of existingCompanies) {
      if (comp.externalId) {
        companyByExtId.set(comp.externalId, { id: comp.id, name: comp.name });
      }
      if (comp.domain) {
        companyByDomain.set(comp.domain.toLowerCase(), {
          id: comp.id,
          name: comp.name,
        });
      }
    }

    const existingCustomers = await db
      .select({ id: customers.id, primaryEmail: customers.primaryEmail })
      .from(customers)
      .where(eq(customers.organizationId, orgId));
    for (const cust of existingCustomers) {
      if (cust.primaryEmail) {
        customerByEmail.set(cust.primaryEmail.toLowerCase(), cust.id);
      }
    }

    const [maxNumRow] = await db
      .select({
        maxNum: sql<number>`coalesce(max(${conversations.number}), 1000)`,
      })
      .from(conversations)
      .where(eq(conversations.organizationId, orgId));
    let nextFallbackNumber = Number(maxNumRow?.maxNum || 1000) + 1;

    const importSingleConversation = async (
      c: any,
      targetMailboxId: string,
      hsMailboxNum: number,
      targetMailboxName: string
    ) => {
      const convExtId = String(c.id);
      const bucketKey = String(hsMailboxNum);
      if (!perMailboxMap.has(bucketKey)) {
        perMailboxMap.set(bucketKey, {
          hsMailboxId: hsMailboxNum,
          hsMailboxName: `Help Scout #${hsMailboxNum || "All"}`,
          targetMailboxName,
          conversationsCount: 0,
        });
      }
      const mbBucket = perMailboxMap.get(bucketKey)!;

      // Resolve Customer & Company
      const custObj = c.primaryCustomer || c.customer;
      const custEmail = (custObj?.email || "").toLowerCase().trim();
      let localCustomerId = custEmail
        ? customerByEmail.get(custEmail)
        : undefined;

      if (custEmail && !localCustomerId) {
        let fullCust: any = null;
        if (custObj?.id) {
          await sleep(40);
          fullCust = await hsRequest<any>(`/customers/${custObj.id}`).catch(
            () => null
          );
        }

        let companyId: string | null = null;
        let companyName: string | null = null;

        if (fullCust?.organizationId) {
          const orgExtId = String(fullCust.organizationId);
          if (companyByExtId.has(orgExtId)) {
            const cached = companyByExtId.get(orgExtId)!;
            companyId = cached.id;
            companyName = cached.name;
          } else {
            await sleep(40);
            const hsOrg = await hsRequest<any>(
              `/organizations/${orgExtId}`
            ).catch(() => null);
            if (hsOrg?.id) {
              const domains = Array.isArray(hsOrg.domains)
                ? hsOrg.domains
                : [];
              const [insertedComp] = await db
                .insert(customerCompanies)
                .values({
                  organizationId: orgId,
                  name: (hsOrg.name || "Client Company").slice(0, 180),
                  domain: domains[0]?.slice(0, 180) || null,
                  domains,
                  website: hsOrg.website?.slice(0, 255) || null,
                  description: hsOrg.description || null,
                  industry: hsOrg.industry?.slice(0, 120) || null,
                  location: hsOrg.location?.slice(0, 160) || null,
                  notes: hsOrg.note || null,
                  externalSource: "helpscout",
                  externalId: orgExtId,
                })
                .returning({
                  id: customerCompanies.id,
                  name: customerCompanies.name,
                });
              if (insertedComp) {
                companyId = insertedComp.id;
                companyName = insertedComp.name;
                companyByExtId.set(orgExtId, insertedComp);
                progress.companiesImported++;
              }
            }
          }
        }

        if (!companyId && custEmail.includes("@")) {
          const domain = custEmail.split("@")[1]?.toLowerCase();
          const isGeneric = [
            "gmail.com",
            "yahoo.com",
            "outlook.com",
            "hotmail.com",
            "icloud.com",
          ].includes(domain);
          if (domain && !isGeneric) {
            if (companyByDomain.has(domain)) {
              const cached = companyByDomain.get(domain)!;
              companyId = cached.id;
              companyName = cached.name;
            } else {
              const base = domain.split(".")[0];
              const derivedName = base.charAt(0).toUpperCase() + base.slice(1);
              const [insertedComp] = await db
                .insert(customerCompanies)
                .values({
                  organizationId: orgId,
                  name: derivedName,
                  domain,
                  domains: [domain],
                  externalSource: "helpscout",
                  externalId: `domain:${domain}`,
                })
                .onConflictDoNothing()
                .returning({
                  id: customerCompanies.id,
                  name: customerCompanies.name,
                });
              if (insertedComp) {
                companyId = insertedComp.id;
                companyName = insertedComp.name;
                companyByDomain.set(domain, insertedComp);
                progress.companiesImported++;
              }
            }
          }
        }

        const firstName = fullCust?.firstName || custObj?.first || null;
        const lastName = fullCust?.lastName || custObj?.last || null;
        const fullName =
          `${firstName || ""} ${lastName || ""}`.trim() || custEmail;

        const phones = (fullCust?._embedded?.phones || []).map((p: any) => ({
          value: p.value,
          type: p.type,
        }));
        const chats = (fullCust?._embedded?.chats || []).map((ch: any) => ({
          value: ch.value,
          type: ch.type,
        }));
        const websites = (fullCust?._embedded?.websites || []).map(
          (w: any) => w.value
        );

        const [insertedCust] = await db
          .insert(customers)
          .values({
            organizationId: orgId,
            firstName: firstName?.slice(0, 120) || null,
            lastName: lastName?.slice(0, 120) || null,
            fullName: fullName.slice(0, 255),
            primaryEmail: custEmail.slice(0, 255),
            companyId,
            companyName: companyName?.slice(0, 180) || null,
            jobTitle: fullCust?.jobTitle?.slice(0, 160) || null,
            avatarUrl:
              (fullCust?.photoUrl || custObj?.photoUrl)?.slice(0, 512) || null,
            phones,
            chats,
            websites,
            backgroundNotes: fullCust?.background || null,
            addressLines: fullCust?.address?.lines || [],
            city: fullCust?.address?.city?.slice(0, 120) || null,
            state: fullCust?.address?.state?.slice(0, 120) || null,
            postalCode: fullCust?.address?.postalCode?.slice(0, 32) || null,
            country: fullCust?.address?.country?.slice(0, 8) || null,
            externalSource: "helpscout",
            externalId: custObj?.id ? String(custObj.id) : null,
          })
          .onConflictDoNothing()
          .returning({ id: customers.id });

        if (insertedCust) {
          localCustomerId = insertedCust.id;
          customerByEmail.set(custEmail, localCustomerId);
          progress.customersImported++;

          const allEmails = new Set<string>([custEmail]);
          for (const em of fullCust?._embedded?.emails || []) {
            if (em.value) allEmails.add(em.value.toLowerCase().trim());
          }
          for (const emAddr of allEmails) {
            await db
              .insert(customerEmails)
              .values({
                organizationId: orgId,
                customerId: localCustomerId,
                email: emAddr,
                isPrimary: emAddr === custEmail,
              })
              .onConflictDoNothing();
          }
        } else {
          const [existingCust] = await db
            .select({ id: customers.id })
            .from(customers)
            .where(
              and(
                eq(customers.organizationId, orgId),
                eq(customers.primaryEmail, custEmail.slice(0, 255))
              )
            )
            .limit(1);
          if (existingCust) {
            localCustomerId = existingCust.id;
            customerByEmail.set(custEmail, localCustomerId);
          }
        }
      }

      // Upsert Conversation
      let [existingConv] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            eq(conversations.externalSource, "helpscout"),
            eq(conversations.externalId, convExtId)
          )
        )
        .limit(1);

      let wasAlreadyImportedWithThreads = false;
      if (existingConv) {
        const [existingThread] = await db
          .select({ id: messages.id })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, existingConv.id),
              eq(messages.externalSource, "helpscout")
            )
          )
          .limit(1);
        if (existingThread) {
          wasAlreadyImportedWithThreads = true;
        }
      }

      if (!existingConv) {
        let ticketNum = Number(c.number) || nextFallbackNumber++;
        const [numConflict] = await db
          .select({ id: conversations.id })
          .from(conversations)
          .where(
            and(
              eq(conversations.organizationId, orgId),
              eq(conversations.number, ticketNum)
            )
          )
          .limit(1);
        if (numConflict) {
          ticketNum = nextFallbackNumber++;
        }

        const mappedStatus =
          c.status === "active"
            ? "open"
            : c.status === "pending"
            ? "pending"
            : c.status === "spam"
            ? "spam"
            : "closed";

        const assignedUserId = userMatcher.resolveLocalUserId({
          hsUserId: c.assignee?.id,
          email: c.assignee?.email,
        });
        if (assignedUserId) {
          progress.assignedConversationsCount++;
        }

        const [insertedConv] = await db
          .insert(conversations)
          .values({
            organizationId: orgId,
            number: ticketNum,
            mailboxId: targetMailboxId,
            customerId: localCustomerId || null,
            customerEmail: custEmail || null,
            assignedUserId,
            status: mappedStatus,
            state: c.state === "deleted" ? "deleted" : "published",
            subject: (c.subject || "(No subject)").slice(0, 998),
            preview: (c.preview || "").slice(0, 255),
            ccEmails: Array.isArray(c.cc) ? c.cc : [],
            bccEmails: Array.isArray(c.bcc) ? c.bcc : [],
            customFields: [],
            threadsCount: c.threads || 1,
            imported: true,
            sourceType: (c.type || "email").slice(0, 24),
            sourceVia: c.source?.via === "user" ? "user" : "customer",
            createdAt: c.createdAt ? new Date(c.createdAt) : new Date(),
            closedAt: c.closedAt ? new Date(c.closedAt) : null,
            lastReplyAt: c.userUpdatedAt
              ? new Date(c.userUpdatedAt)
              : new Date(),
            externalSource: "helpscout",
            externalId: convExtId,
          })
          .returning({ id: conversations.id });

        existingConv = insertedConv;
        progress.conversationsImported++;
        mbBucket.conversationsCount++;
      }

      if (!existingConv) return;

      // Link Conversation Tags
      for (const tg of c.tags || []) {
        const tagName = (tg.tag || tg.name || String(tg)).trim();
        if (!tagName) continue;
        const slug = slugify(tagName);
        let tagId = tagSlugToId.get(slug);
        if (!tagId) {
          const [insertedTag] = await db
            .insert(tags)
            .values({
              organizationId: orgId,
              name: tagName.slice(0, 80),
              slug,
              color: HS_TAG_COLOR_MAP[tg.color || "none"] || "#64748b",
              externalSource: "helpscout",
              externalId: tg.id ? String(tg.id) : null,
            })
            .onConflictDoNothing()
            .returning({ id: tags.id });
          if (insertedTag) {
            tagId = insertedTag.id;
            tagSlugToId.set(slug, tagId);
            progress.tagsImported++;
          } else {
            const [existingTag] = await db
              .select({ id: tags.id })
              .from(tags)
              .where(and(eq(tags.organizationId, orgId), eq(tags.slug, slug)))
              .limit(1);
            if (existingTag) {
              tagId = existingTag.id;
              tagSlugToId.set(slug, tagId);
            }
          }
        }
        if (tagId) {
          await db
            .insert(conversationTags)
            .values({
              organizationId: orgId,
              conversationId: existingConv.id,
              tagId,
            })
            .onConflictDoNothing();
        }
      }

      // Fast resume skip for conversations already imported with threads
      if (wasAlreadyImportedWithThreads) {
        return;
      }

      // Fetch & Import Threads (Messages, Internal Notes & Line Items)
      await sleep(50);
      const threadsPage1 = await hsRequest<any>(
        `/conversations/${c.id}/threads?page=1`
      ).catch(() => ({ _embedded: { threads: [] } }));
      const allRawThreads: any[] = [...(threadsPage1._embedded?.threads || [])];
      const threadTotalPages = threadsPage1.page?.totalPages || 1;
      for (let thPage = 2; thPage <= threadTotalPages; thPage++) {
        await sleep(45);
        const nextThreadsPage = await hsRequest<any>(
          `/conversations/${c.id}/threads?page=${thPage}`
        ).catch(() => ({ _embedded: { threads: [] } }));
        allRawThreads.push(...(nextThreadsPage._embedded?.threads || []));
      }
      const threadsList = allRawThreads.slice().reverse();

      for (let tIdx = 0; tIdx < threadsList.length; tIdx++) {
        const t = threadsList[tIdx];
        const msgExtId = String(t.id);

        const [existingMsg] = await db
          .select({ id: messages.id })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, existingConv.id),
              eq(messages.externalSource, "helpscout"),
              eq(messages.externalId, msgExtId)
            )
          )
          .limit(1);

        if (existingMsg) continue;

        let msgType = "customer_reply";
        if (t.type === "reply" || t.type === "message") {
          msgType = "agent_reply";
        } else if (t.type === "note") {
          msgType = "internal_note";
        } else if (t.type === "lineitem") {
          msgType = "line_item";
        }

        const authorName = t.createdBy
          ? `${t.createdBy.first || ""} ${t.createdBy.last || ""}`.trim() ||
            t.createdBy.email
          : "System";
        const senderUserId =
          t.createdBy?.type === "user"
            ? userMatcher.resolveLocalUserId({
                hsUserId: t.createdBy?.id,
                email: t.createdBy?.email,
              })
            : null;

        const rawBodyHtml =
          t.type === "lineitem"
            ? t.action?.text ||
              (t.assignedTo
                ? `Assigned to ${`${t.assignedTo.first || ""} ${t.assignedTo.last || ""}`.trim() || t.assignedTo.email || "agent"}`
                : t.status
                ? `Status changed to ${t.status}`
                : "Activity log")
            : t.body || "";

        const noteMentions =
          msgType === "internal_note"
            ? userMatcher.rewriteNoteMentionsSilently(rawBodyHtml)
            : { bodyHtml: rawBodyHtml, mentionedUserIds: [] as string[] };
        const bodyHtml = noteMentions.bodyHtml;
        if (noteMentions.mentionedUserIds.length > 0) {
          progress.mentionsLinkedCount += noteMentions.mentionedUserIds.length;
        }

        const threadAttachments = t._embedded?.attachments || [];
        const [insertedMsg] = await db
          .insert(messages)
          .values({
            organizationId: orgId,
            conversationId: existingConv.id,
            mailboxId: targetMailboxId,
            type: msgType,
            state: "published",
            senderUserId,
            senderCustomerId:
              msgType === "customer_reply" ? localCustomerId || null : null,
            fromEmail: t.createdBy?.email?.slice(0, 255) || null,
            fromName: authorName?.slice(0, 255) || null,
            toEmails: Array.isArray(t.to) ? t.to : [],
            ccEmails: Array.isArray(t.cc) ? t.cc : [],
            bccEmails: Array.isArray(t.bcc) ? t.bcc : [],
            bodyHtml,
            bodyText: stripHtml(bodyHtml),
            mentionedUserIds: noteMentions.mentionedUserIds,
            actionType:
              t.type === "lineitem" ? t.action?.type || "activity" : null,
            actionData: t.type === "lineitem" ? t.action || null : null,
            hasAttachments: threadAttachments.length > 0,
            isFirst: tIdx === 0,
            externalSource: "helpscout",
            externalId: msgExtId,
            createdAt: t.createdAt ? new Date(t.createdAt) : new Date(),
          })
          .returning({ id: messages.id });

        progress.messagesImported++;
        if (msgType === "internal_note") {
          progress.notesImported++;
        }

        if (insertedMsg && threadAttachments.length > 0) {
          let anyAttSaved = false;
          for (const att of threadAttachments) {
            if (!att?.id) continue;
            await sleep(40);
            try {
              const attData = await hsRequest<{ data?: string }>(
                `/conversations/${c.id}/attachments/${att.id}/data`
              );
              if (!attData?.data) continue;
              const buffer = Buffer.from(attData.data, "base64");
              const fileName = (
                att.filename || `attachment-${att.id}`
              ).slice(0, 255);
              const storageKey = buildStorageKey(orgId, fileName);
              await storage.upload(storageKey, buffer);

              await db.insert(attachments).values({
                organizationId: orgId,
                conversationId: existingConv.id,
                messageId: insertedMsg.id,
                fileName,
                mimeType: (
                  att.mimeType || "application/octet-stream"
                ).slice(0, 128),
                sizeBytes: buffer.length || Number(att.size) || 0,
                storageKey,
                contentId: att.cid || null,
                isInline: Boolean(att.cid),
                isPublic: false,
                uploadedByUserId: senderUserId,
              });
              progress.attachmentsImported++;
              anyAttSaved = true;
            } catch (attErr: any) {
              console.warn(
                `[HelpScout Background Import] Failed attachment ${att.id} on conv ${c.id}:`,
                attErr?.message
              );
            }
          }
          if (anyAttSaved) {
            await db
              .update(conversations)
              .set({ hasAttachments: true })
              .where(eq(conversations.id, existingConv.id));
          }
        }
      }
    };

    let processedThisStep = 0;

    while (state.passIndex < state.passes.length) {
      if (await isPausedByUser()) {
        await persistBackgroundState({ status: "cancelled" });
        return;
      }

      const pass = state.passes[state.passIndex];
      if (pass.nextPage > pass.totalPages) {
        state.passIndex++;
        progress.mailboxesImported++;
        continue;
      }

      const pagePayload = await hsRequest<any>(
        `${pass.filterQuery}&page=${pass.nextPage}`
      );
      const pageConvs: any[] = pagePayload._embedded?.conversations || [];

      progress.currentPage = state.pagesCompletedSoFar + 1;
      progress.lastCursor = `hs:${pass.hsMailboxId}:page:${pass.nextPage}/${pass.totalPages}`;

      while (pass.nextConvIndex < pageConvs.length) {
        if (await isPausedByUser()) {
          await persistBackgroundState({ status: "cancelled" });
          return;
        }

        const conv = pageConvs[pass.nextConvIndex];
        try {
          await importSingleConversation(
            conv,
            pass.targetMailboxId,
            pass.hsMailboxId,
            pass.targetMailboxName
          );
        } catch (convErr: any) {
          const msg = `Conv #${conv?.number || conv?.id}: ${convErr?.message || String(convErr)}`;
          console.warn("[HelpScout Background Import] Conversation error:", msg);
          pushErrorLog(msg);
        }

        pass.nextConvIndex++;
        processedThisStep++;
        progress.processedConversations++;
        if (progress.processedConversations > progress.totalConversations) {
          progress.totalConversations = progress.processedConversations;
        }
        const denom = Math.max(1, progress.totalConversations);
        progress.percent = Math.min(
          98,
          20 + Math.round((progress.processedConversations / denom) * 78)
        );
        progress.message = `Imported ${progress.processedConversations.toLocaleString()}/${progress.totalConversations.toLocaleString()} conversations (page ${progress.currentPage}/${Math.max(1, progress.totalPages)}) — ${progress.messagesImported.toLocaleString()} threads, ${progress.notesImported.toLocaleString()} notes, ${progress.attachmentsImported.toLocaleString()} files...`;

        if (
          processedThisStep >= MAX_CONVS_PER_STEP ||
          Date.now() - stepStartedAt >= MAX_STEP_MS
        ) {
          break;
        }
      }

      if (pass.nextConvIndex >= pageConvs.length) {
        pass.nextPage++;
        pass.nextConvIndex = 0;
        state.pagesCompletedSoFar++;
        if (pass.nextPage > pass.totalPages) {
          state.passIndex++;
          progress.mailboxesImported++;
        }
      }

      await persistMigrationJob();

      if (
        processedThisStep >= MAX_CONVS_PER_STEP ||
        Date.now() - stepStartedAt >= MAX_STEP_MS
      ) {
        break;
      }
    }

    if (state.passIndex < state.passes.length) {
      await persistMigrationJob();
      await persistBackgroundState({
        status: "pending",
        runAt: new Date(),
        lockedAt: null,
        attempts: 0,
      });
      return;
    }

    await syncOrganizationConversationCounter(db, orgId).catch((syncErr) => {
      console.warn(
        "[HelpScout Background Import] Failed to sync conversation counter:",
        syncErr
      );
    });

    const totalMailboxesCount = Math.max(1, state.passes.length);
    const summaryMessage = `Import complete across ${totalMailboxesCount} mailbox(es)! ${progress.conversationsImported.toLocaleString()} new conversations imported (${progress.processedConversations.toLocaleString()} total processed, ${progress.assignedConversationsCount.toLocaleString()} assigned to matched teammates), ${progress.messagesImported.toLocaleString()} messages (${progress.notesImported.toLocaleString()} internal notes, ${progress.mentionsLinkedCount.toLocaleString()} @mentions linked), ${progress.attachmentsImported.toLocaleString()} attachments, ${progress.customersImported.toLocaleString()} contacts, and ${progress.companiesImported.toLocaleString()} companies imported.`;

    progress.phase = "completed";
    progress.percent = 100;
    progress.message = summaryMessage;
    progress.summaryMessage = summaryMessage;
    await persistMigrationJob("completed", true);
    await persistBackgroundState();
  } catch (err: any) {
    const errMsg = err?.message || "Help Scout background import failed.";
    console.error("[HelpScout Background Import Error]", err);
    pushErrorLog(errMsg);
    progress.phase = "failed";
    progress.message = errMsg;

    await syncOrganizationConversationCounter(db, orgId).catch(() => {});
    await persistMigrationJob("failed", true);
    await persistBackgroundState({
      status: "failed",
      lastError: errMsg.slice(0, 1000),
    });
  }
}

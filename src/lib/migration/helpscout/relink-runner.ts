import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db as publicDb, getTenantDb } from "@/db";
import {
  backgroundJobs,
  conversations,
  conversationTags,
  messages,
  migrationJobs,
  tags,
} from "@/db/schema";
import { getCfExecutionContext } from "@/cloudflare/env";
import { recordAuditLog } from "@/lib/audit";
import { decryptToken, encryptToken, type EncryptedPayload } from "@/lib/crypto/tokens";
import {
  getHelpScoutAccessToken,
  helpScoutFetch,
  sleep,
} from "@/lib/migration/helpscout/client";
import {
  buildHelpScoutUserMatcher,
  fetchHelpScoutUsers,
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
const MAX_PAGES_PER_STEP = 6;
const MAX_DIRECT_CONVS_PER_STEP = 15;
const MAX_DIRECT_LOOKUP_THRESHOLD = 60;
const MAX_NOTES_PER_STEP = 150;
const MAX_STEP_MS = 18_000;
const STALE_LOCK_MS = 90_000;

export interface StartHelpScoutRelinkParams {
  jobId: string;
  orgId: string;
  userId: string;
  appId: string;
  appSecret: string;
  hsMailboxIds?: string[];
  syncMissingTags: boolean;
  overwriteExistingAssignees: boolean;
}

interface RelinkPassState {
  filterQuery: string;
  totalPages: number;
  totalElements: number;
  nextPage: number;
}

interface StoredRelinkProgressState {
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
  assignedConversationsCount: number;
  matchedTeamMembersCount: number;
  mentionsLinkedCount: number;
  messagesAttributedCount: number;
  tagsLinkedCount: number;
  tagsImported: number;
  syncMissingTags: boolean;
  overwriteExistingAssignees: boolean;
  currentPage: number;
  totalPages: number;
  scope: "relink";
  summaryMessage: string;
}

interface StoredHelpScoutRelinkPayload {
  kind: "helpscout_relink";
  jobId: string;
  orgId: string;
  userId: string;
  appId: string;
  encryptedSecret: EncryptedPayload;
  encryptedAccessToken?: EncryptedPayload | null;
  tokenFetchedAt?: number;
  hsMailboxIds: string[];
  syncMissingTags: boolean;
  overwriteExistingAssignees: boolean;
  stage: "init" | "conversations" | "messages" | "mentions";
  hsUsers: HelpScoutWorkspaceUser[];
  passes: RelinkPassState[];
  passIndex: number;
  pagesCompletedSoFar: number;
  memberBackfillIndex: number;
  lastNoteId: string;
  directExternalIds?: string[];
  directIndex?: number;
  targetCandidateCount?: number;
  matchedCandidateCount?: number;
  errorLog: string[];
  progress: StoredRelinkProgressState;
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

function triggerBackgroundJobRun(jobId: string): void {
  const cfCtx = getCfExecutionContext();
  const runner = runJobById(jobId).catch((err) => {
    console.error(`[HelpScout Relink D1 Runner] Step error for ${jobId}:`, err);
  });
  if (cfCtx?.waitUntil) {
    cfCtx.waitUntil(runner);
  } else {
    void runner;
  }
}

function toDbPayload(
  state: StoredHelpScoutRelinkPayload
): Record<string, unknown> {
  const clone: Record<string, unknown> = { ...state };
  delete clone._jobId;
  return clone;
}

export async function isHelpScoutRelinkRunning(orgId: string): Promise<boolean> {
  const activeRows = await publicDb
    .select({
      id: backgroundJobs.id,
      payload: backgroundJobs.payload,
    })
    .from(backgroundJobs)
    .where(
      and(
        eq(backgroundJobs.organizationId, orgId),
        eq(backgroundJobs.queueName, QUEUE_NAMES.MIGRATION_RELINK),
        inArray(backgroundJobs.status, ["pending", "processing"])
      )
    );

  return activeRows.some((r) => r.payload?.kind === "helpscout_relink");
}

export async function nudgeHelpScoutRelinkIfPending(orgId: string): Promise<void> {
  const activeRows = await publicDb
    .select()
    .from(backgroundJobs)
    .where(
      and(
        eq(backgroundJobs.organizationId, orgId),
        eq(backgroundJobs.queueName, QUEUE_NAMES.MIGRATION_RELINK),
        inArray(backgroundJobs.status, ["pending", "processing"])
      )
    )
    .orderBy(desc(backgroundJobs.createdAt))
    .limit(10);

  const match = activeRows.find((r) => r.payload?.kind === "helpscout_relink");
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

export async function startBackgroundHelpScoutRelink(
  params: StartHelpScoutRelinkParams
): Promise<string | null> {
  const cleanMailboxIds = Array.from(
    new Set((params.hsMailboxIds || []).map((id) => id.trim()).filter(Boolean))
  );

  const initialPayload: StoredHelpScoutRelinkPayload = {
    kind: "helpscout_relink",
    jobId: params.jobId,
    orgId: params.orgId,
    userId: params.userId,
    appId: params.appId,
    encryptedSecret: encryptToken(params.appSecret),
    encryptedAccessToken: null,
    tokenFetchedAt: 0,
    hsMailboxIds: cleanMailboxIds,
    syncMissingTags: params.syncMissingTags,
    overwriteExistingAssignees: params.overwriteExistingAssignees,
    stage: "init",
    hsUsers: [],
    passes: [],
    passIndex: 0,
    pagesCompletedSoFar: 0,
    memberBackfillIndex: 0,
    lastNoteId: "",
    errorLog: [],
    progress: {
      mailboxesImported: 0,
      customersImported: 0,
      conversationsImported: 0,
      messagesImported: 0,
      kbArticlesImported: 0,
      lastCursor: "",
      percent: 2,
      message: "Matching active HelpDesk team members with Help Scout users...",
      phase: "matching_team",
      processedConversations: 0,
      totalConversations: 0,
      assignedConversationsCount: 0,
      matchedTeamMembersCount: 0,
      mentionsLinkedCount: 0,
      messagesAttributedCount: 0,
      tagsLinkedCount: 0,
      tagsImported: 0,
      syncMissingTags: params.syncMissingTags,
      overwriteExistingAssignees: params.overwriteExistingAssignees,
      currentPage: 0,
      totalPages: 0,
      scope: "relink",
      summaryMessage: "",
    },
  };

  const [created] = await publicDb
    .insert(backgroundJobs)
    .values({
      queueName: QUEUE_NAMES.MIGRATION_RELINK,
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

export async function cancelActiveHelpScoutRelink(orgId: string): Promise<boolean> {
  const activeBgRows = await publicDb
    .select()
    .from(backgroundJobs)
    .where(
      and(
        eq(backgroundJobs.organizationId, orgId),
        eq(backgroundJobs.queueName, QUEUE_NAMES.MIGRATION_RELINK),
        inArray(backgroundJobs.status, ["pending", "processing"])
      )
    );

  const matchingBgIds = activeBgRows
    .filter((r) => r.payload?.kind === "helpscout_relink")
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
        eq(migrationJobs.mode, "relink"),
        eq(migrationJobs.status, "running")
      )
    );

  for (const mj of runningMigrationJobs) {
    const processed = Number(mj.progress?.processedConversations || 0);
    const assigned = Number(mj.progress?.assignedConversationsCount || 0);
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
          message: `Re-link paused after checking ${processed.toLocaleString()} Help Scout conversations (${assigned.toLocaleString()} assignments updated). Click Re-link Team Assignments later to run again safely.`,
        },
      })
      .where(eq(migrationJobs.id, mj.id));
  }

  return matchingBgIds.length > 0 || runningMigrationJobs.length > 0;
}

export async function processHelpScoutRelinkStep(
  rawPayload: Record<string, unknown>
): Promise<void> {
  const stepStartedAt = Date.now();
  const state: StoredHelpScoutRelinkPayload = {
    ...(rawPayload as unknown as StoredHelpScoutRelinkPayload),
  };
  const bgJobId = state._jobId ? String(state._jobId) : "";
  const {
    jobId,
    orgId,
    userId,
    appId,
    hsMailboxIds,
    syncMissingTags,
    overwriteExistingAssignees,
  } = state;
  const db = getTenantDb(orgId);
  const progress = state.progress;
  const errorLog = Array.isArray(state.errorLog) ? [...state.errorLog] : [];

  const pushErrorLog = (msg: string) => {
    if (errorLog.length < 50) {
      errorLog.push(msg);
    }
    state.errorLog = errorLog;
  };

  const persistMigrationJob = async (
    statusOverride?: "running" | "completed" | "failed" | "paused",
    completed = false
  ) => {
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
        console.warn("[HelpScout Relink D1 Runner] Failed to persist migrationJob:", dbErr);
      });
  };

  const persistBackgroundState = async (
    extraFields: Partial<typeof backgroundJobs.$inferInsert> = {}
  ) => {
    if (!bgJobId) return;
    await publicDb
      .update(backgroundJobs)
      .set({
        payload: toDbPayload(state),
        updatedAt: new Date(),
        ...extraFields,
      })
      .where(eq(backgroundJobs.id, bgJobId));
  };

  const requeueNextStep = async () => {
    await persistMigrationJob();
    await persistBackgroundState({
      status: "pending",
      runAt: new Date(),
      lockedAt: null,
      attempts: 0,
    });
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

  let activeToken = "";
  if (
    state.encryptedAccessToken &&
    state.tokenFetchedAt &&
    Date.now() - state.tokenFetchedAt < TOKEN_REFRESH_INTERVAL_MS
  ) {
    try {
      activeToken = decryptToken(
        state.encryptedAccessToken.cipherText,
        state.encryptedAccessToken.iv,
        state.encryptedAccessToken.authTag
      );
    } catch {
      activeToken = "";
    }
  }

  const ensureFreshToken = async (force = false): Promise<string> => {
    if (
      force ||
      !activeToken ||
      !state.tokenFetchedAt ||
      Date.now() - state.tokenFetchedAt > TOKEN_REFRESH_INTERVAL_MS
    ) {
      activeToken = await getHelpScoutAccessToken(appId, appSecret);
      state.encryptedAccessToken = encryptToken(activeToken);
      state.tokenFetchedAt = Date.now();
    }
    return activeToken;
  };

  const hsRequest = async <T = any>(path: string): Promise<T> => {
    const tok = await ensureFreshToken();
    try {
      return await helpScoutFetch<T>(path, tok);
    } catch (err: any) {
      const msg = String(err?.message || err || "");
      if (/\(401\)|unauthorized/i.test(msg)) {
        const refreshed = await ensureFreshToken(true);
        return await helpScoutFetch<T>(path, refreshed);
      }
      throw err;
    }
  };

  try {
    // STAGE 1: INIT & DISCOVERY
    if (state.stage === "init") {
      const tok = await ensureFreshToken(true);
      const [orgMemberLookup, hsUsers, [importedCountRow]] = await Promise.all([
        loadOrgMemberEmailLookup(orgId),
        fetchHelpScoutUsers(tok),
        db
          .select({ count: sql<number>`COUNT(*)` })
          .from(conversations)
          .where(
            and(
              eq(conversations.organizationId, orgId),
              eq(conversations.externalSource, "helpscout")
            )
          ),
      ]);

      state.hsUsers = hsUsers;
      const userMatcher = buildHelpScoutUserMatcher(orgMemberLookup, hsUsers);
      progress.matchedTeamMembersCount = userMatcher.matchedMembersCount;

      if (Number(importedCountRow?.count || 0) === 0) {
        const msg = "No imported Help Scout conversations found in this workspace.";
        progress.phase = "completed";
        progress.percent = 100;
        progress.message = msg;
        progress.summaryMessage = msg;
        await persistMigrationJob("completed", true);
        await persistBackgroundState();
        return;
      }

      if (userMatcher.matchedMembersCount === 0 && !syncMissingTags) {
        const msg = `Skipped scan: 0 of ${orgMemberLookup.membersByEmail.size} active HelpDesk team member(s) matched any Help Scout user by email. Invite teammates using their Help Scout email address and have them accept first, then click Re-link Team Assignments again.`;
        progress.phase = "completed";
        progress.percent = 100;
        progress.message = msg;
        progress.summaryMessage = msg;
        await persistMigrationJob("completed", true);
        await persistBackgroundState();
        return;
      }

      const candidateFilters = [
        eq(conversations.organizationId, orgId),
        eq(conversations.externalSource, "helpscout"),
        isNotNull(conversations.externalId),
      ];
      if (!overwriteExistingAssignees && !syncMissingTags) {
        candidateFilters.push(isNull(conversations.assignedUserId));
      }

      const [candidateCountRow] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(conversations)
        .where(and(...candidateFilters));
      const candidateCount = Number(candidateCountRow?.count || 0);

      if (candidateCount === 0) {
        state.stage = "messages";
        state.memberBackfillIndex = 0;
        progress.phase = "relinking_messages";
        progress.percent = 85;
        progress.message =
          "All imported conversations are already assigned. Checking agent reply & note attribution...";
        await requeueNextStep();
        return;
      }

      state.targetCandidateCount = candidateCount;
      state.matchedCandidateCount = 0;

      progress.percent = 10;
      progress.phase = "discovering";
      progress.message = `Matched ${progress.matchedTeamMembersCount} team member(s) by email. Checking ${candidateCount.toLocaleString()} imported ticket(s)...`;
      await persistMigrationJob();

      const filterQueries =
        hsMailboxIds.length > 0
          ? hsMailboxIds.map(
              (id) =>
                `/conversations?mailbox=${encodeURIComponent(id)}&status=all&pageSize=50`
            )
          : [`/conversations?status=all&pageSize=50`];

      const passes: RelinkPassState[] = [];
      let totalConvs = 0;
      let totalPages = 0;

      for (const filterQuery of filterQueries) {
        if (await isPausedByUser()) {
          await persistBackgroundState({ status: "cancelled" });
          return;
        }
        const firstPage = await hsRequest<any>(`${filterQuery}&page=1`);
        const embedded = firstPage._embedded?.conversations || [];
        const tp = Math.max(1, Number(firstPage.page?.totalPages || 1));
        const te = Number(firstPage.page?.totalElements ?? embedded.length);
        passes.push({
          filterQuery,
          totalPages: tp,
          totalElements: te,
          nextPage: 1,
        });
        totalConvs += te;
        totalPages += tp;
      }

      if (candidateCount <= MAX_DIRECT_LOOKUP_THRESHOLD && totalPages > 3) {
        const candidateRows = await db
          .select({ externalId: conversations.externalId })
          .from(conversations)
          .where(and(...candidateFilters))
          .limit(MAX_DIRECT_LOOKUP_THRESHOLD);

        state.directExternalIds = candidateRows
          .map((r) => String(r.externalId || "").trim())
          .filter(Boolean);
        state.directIndex = 0;
        state.passes = [];
        state.passIndex = 0;
        state.pagesCompletedSoFar = 0;
        state.stage = "conversations";
        progress.totalConversations = state.directExternalIds.length;
        progress.totalPages = 1;
        progress.phase = "relinking_conversations";
        progress.percent = 12;
        progress.message = `Matched ${progress.matchedTeamMembersCount} team member(s). Directly checking ${state.directExternalIds.length} imported ticket(s)...`;
        await requeueNextStep();
        return;
      }

      state.directExternalIds = [];
      state.directIndex = 0;
      state.passes = passes;
      state.passIndex = 0;
      state.pagesCompletedSoFar = 0;
      state.stage = "conversations";
      progress.totalConversations = totalConvs;
      progress.totalPages = totalPages;
      progress.phase = "relinking_conversations";
      progress.percent = 12;
      await requeueNextStep();
      return;
    }

    // STAGE 2: DIRECT OR PAGINATED CONVERSATION ASSIGNEE & TAG SYNC
    if (state.stage === "conversations") {
      const orgMemberLookup = await loadOrgMemberEmailLookup(orgId);
      const userMatcher = buildHelpScoutUserMatcher(orgMemberLookup, state.hsUsers);

      const tagSlugToId = new Map<string, string>();
      if (syncMissingTags) {
        const existingLocalTags = await db
          .select({ id: tags.id, slug: tags.slug })
          .from(tags)
          .where(eq(tags.organizationId, orgId));
        for (const t of existingLocalTags) {
          tagSlugToId.set(t.slug, t.id);
        }
      }

      const applyConversationRelink = async (
        c: any,
        localConv: { id: string; assignedUserId: string | null }
      ) => {
        const matchedUserId = userMatcher.resolveLocalUserId({
          hsUserId: c.assignee?.id,
          email: c.assignee?.email,
        });

        const shouldUpdateAssignee =
          Boolean(matchedUserId) &&
          (overwriteExistingAssignees
            ? localConv.assignedUserId !== matchedUserId
            : !localConv.assignedUserId);

        if (shouldUpdateAssignee && matchedUserId) {
          await db
            .update(conversations)
            .set({
              assignedUserId: matchedUserId,
              updatedAt: new Date(),
            })
            .where(eq(conversations.id, localConv.id));
          localConv.assignedUserId = matchedUserId;
          progress.assignedConversationsCount++;
        }

        if (syncMissingTags && Array.isArray(c.tags) && c.tags.length > 0) {
          for (const tg of c.tags) {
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
                  .where(
                    and(
                      eq(tags.organizationId, orgId),
                      eq(tags.slug, slug)
                    )
                  )
                  .limit(1);
                if (existingTag) {
                  tagId = existingTag.id;
                  tagSlugToId.set(slug, tagId);
                }
              }
            }

            if (tagId) {
              const [linked] = await db
                .insert(conversationTags)
                .values({
                  organizationId: orgId,
                  conversationId: localConv.id,
                  tagId,
                })
                .onConflictDoNothing()
                .returning({ id: conversationTags.id });
              if (linked) {
                progress.tagsLinkedCount++;
              }
            }
          }
        }
      };

      const directIds = Array.isArray(state.directExternalIds)
        ? state.directExternalIds
        : [];

      if (directIds.length > 0) {
        let idx = Number(state.directIndex || 0);
        const sliceIds = directIds.slice(idx, idx + MAX_DIRECT_CONVS_PER_STEP);
        const localByExt = new Map<
          string,
          { id: string; assignedUserId: string | null }
        >();

        if (sliceIds.length > 0) {
          const localRows = await db
            .select({
              id: conversations.id,
              externalId: conversations.externalId,
              assignedUserId: conversations.assignedUserId,
            })
            .from(conversations)
            .where(
              and(
                eq(conversations.organizationId, orgId),
                eq(conversations.externalSource, "helpscout"),
                inArray(conversations.externalId, sliceIds)
              )
            );
          for (const row of localRows) {
            if (row.externalId) {
              localByExt.set(row.externalId, {
                id: row.id,
                assignedUserId: row.assignedUserId,
              });
            }
          }
        }

        let processedInStep = 0;
        while (idx < directIds.length) {
          if (await isPausedByUser()) {
            await persistBackgroundState({ status: "cancelled" });
            return;
          }

          const extId = directIds[idx];
          const localConv = localByExt.get(extId);

          if (localConv) {
            if (processedInStep > 0) {
              await sleep(60);
            }
            try {
              const hsConv = await hsRequest<any>(
                `/conversations/${encodeURIComponent(extId)}`
              );
              await applyConversationRelink(hsConv, localConv);
            } catch (convErr: any) {
              const msg = String(convErr?.message || convErr || "");
              if (!/\(404\)/.test(msg)) {
                pushErrorLog(`Conv ${extId}: ${msg}`);
              }
            }
          }

          processedInStep++;
          idx++;
          state.directIndex = idx;
          progress.processedConversations++;
          progress.lastCursor = `direct:${idx}/${directIds.length}`;

          const denom = Math.max(1, directIds.length);
          progress.percent = Math.min(85, 12 + Math.round((idx / denom) * 73));
          progress.message = `Directly checked ${idx.toLocaleString()}/${directIds.length.toLocaleString()} imported conversation(s) — ${progress.assignedConversationsCount.toLocaleString()} assignment(s) updated${syncMissingTags ? `, ${progress.tagsLinkedCount.toLocaleString()} tag(s) added` : ""}...`;

          if (
            processedInStep >= MAX_DIRECT_CONVS_PER_STEP ||
            Date.now() - stepStartedAt >= MAX_STEP_MS
          ) {
            break;
          }
        }

        if ((state.directIndex || 0) < directIds.length) {
          await requeueNextStep();
          return;
        }
      } else {
        let pagesThisStep = 0;
        while (state.passIndex < state.passes.length) {
          if (await isPausedByUser()) {
            await persistBackgroundState({ status: "cancelled" });
            return;
          }

          const pass = state.passes[state.passIndex];
          if (!pass || pass.nextPage > pass.totalPages) {
            state.passIndex++;
            progress.mailboxesImported++;
            continue;
          }

          if (pagesThisStep > 0) {
            await sleep(90);
          }

          const pagePayload = await hsRequest<any>(
            `${pass.filterQuery}&page=${pass.nextPage}`
          );
          pagesThisStep++;
          state.pagesCompletedSoFar++;
          progress.currentPage = state.pagesCompletedSoFar;
          progress.lastCursor = `${pass.filterQuery}&page=${pass.nextPage}`;

          const pageConvs: any[] = pagePayload._embedded?.conversations || [];
          const pageExternalIds = pageConvs
            .map((c) => (c?.id !== undefined && c?.id !== null ? String(c.id) : ""))
            .filter(Boolean);

          const localByExternalId = new Map<
            string,
            { id: string; assignedUserId: string | null }
          >();
          if (pageExternalIds.length > 0) {
            const matchingRows = await db
              .select({
                id: conversations.id,
                externalId: conversations.externalId,
                assignedUserId: conversations.assignedUserId,
              })
              .from(conversations)
              .where(
                and(
                  eq(conversations.organizationId, orgId),
                  eq(conversations.externalSource, "helpscout"),
                  inArray(conversations.externalId, pageExternalIds)
                )
              );
            for (const row of matchingRows) {
              if (row.externalId) {
                localByExternalId.set(row.externalId, {
                  id: row.id,
                  assignedUserId: row.assignedUserId,
                });
              }
            }
          }

          for (const c of pageConvs) {
            try {
              const localConv = localByExternalId.get(String(c.id));
              if (localConv) {
                await applyConversationRelink(c, localConv);
                if (
                  overwriteExistingAssignees ||
                  syncMissingTags ||
                  !localConv.assignedUserId
                ) {
                  state.matchedCandidateCount =
                    (state.matchedCandidateCount || 0) + 1;
                }
              }
            } catch (convErr: any) {
              pushErrorLog(
                `Conv #${c?.number || c?.id}: ${convErr?.message || String(convErr)}`
              );
            }

            progress.processedConversations++;
          }

          pass.nextPage++;
          if (pass.nextPage > pass.totalPages) {
            state.passIndex++;
            progress.mailboxesImported++;
          }

          const denom = Math.max(1, progress.totalConversations);
          progress.percent = Math.min(
            85,
            12 + Math.round((progress.processedConversations / denom) * 73)
          );
          progress.message = `Scanned ${progress.processedConversations.toLocaleString()}/${progress.totalConversations.toLocaleString()} conversations (page ${progress.currentPage}/${Math.max(1, progress.totalPages)}) — ${progress.assignedConversationsCount.toLocaleString()} assignments updated${syncMissingTags ? `, ${progress.tagsLinkedCount.toLocaleString()} tags added` : ""}...`;

          if (
            state.targetCandidateCount &&
            (state.matchedCandidateCount || 0) >= state.targetCandidateCount
          ) {
            state.passIndex = state.passes.length;
            break;
          }

          if (
            pagesThisStep >= MAX_PAGES_PER_STEP ||
            Date.now() - stepStartedAt >= MAX_STEP_MS
          ) {
            break;
          }
        }

        if (state.passIndex < state.passes.length) {
          await requeueNextStep();
          return;
        }
      }

      state.stage = "messages";
      state.memberBackfillIndex = 0;
      progress.phase = "relinking_messages";
      progress.percent = 88;
      progress.message =
        "Attributing imported agent replies and internal notes in database...";
      await requeueNextStep();
      return;
    }

    // STAGE 3: MESSAGE SENDER ATTRIBUTION BACKFILL
    if (state.stage === "messages") {
      const orgMemberLookup = await loadOrgMemberEmailLookup(orgId);
      const sortedMembers = Array.from(
        orgMemberLookup.membersByEmail.entries()
      ).sort(([a], [b]) => a.localeCompare(b));

      while (state.memberBackfillIndex < sortedMembers.length) {
        if (await isPausedByUser()) {
          await persistBackgroundState({ status: "cancelled" });
          return;
        }

        const [normEmail, localMember] = sortedMembers[state.memberBackfillIndex];
        const updatedMsgs = await db
          .update(messages)
          .set({ senderUserId: localMember.userId })
          .where(
            and(
              eq(messages.organizationId, orgId),
              eq(messages.externalSource, "helpscout"),
              inArray(messages.type, ["agent_reply", "internal_note"]),
              isNull(messages.senderUserId),
              sql`lower(trim(${messages.fromEmail})) = ${normEmail}`
            )
          )
          .returning({ id: messages.id });

        progress.messagesAttributedCount += updatedMsgs.length;
        state.memberBackfillIndex++;

        if (Date.now() - stepStartedAt >= MAX_STEP_MS) {
          break;
        }
      }

      if (state.memberBackfillIndex < sortedMembers.length) {
        await requeueNextStep();
        return;
      }

      state.stage = "mentions";
      state.lastNoteId = "";
      progress.percent = 92;
      progress.message = "Linking @mentions inside imported internal notes...";
      await requeueNextStep();
      return;
    }

    // STAGE 4: SILENT INTERNAL NOTE @MENTION BACKFILL (CURSOR PAGED)
    if (state.stage === "mentions") {
      const orgMemberLookup = await loadOrgMemberEmailLookup(orgId);
      const userMatcher = buildHelpScoutUserMatcher(orgMemberLookup, state.hsUsers);

      let moreNotesLikely = true;
      while (moreNotesLikely) {
        if (await isPausedByUser()) {
          await persistBackgroundState({ status: "cancelled" });
          return;
        }

        const noteFilters = [
          eq(messages.organizationId, orgId),
          eq(messages.externalSource, "helpscout"),
          eq(messages.type, "internal_note"),
          sql`${messages.bodyHtml} LIKE '%@%'`,
        ];
        if (state.lastNoteId) {
          noteFilters.push(gt(messages.id, state.lastNoteId));
        }

        const noteRows = await db
          .select({
            id: messages.id,
            bodyHtml: messages.bodyHtml,
            mentionedUserIds: messages.mentionedUserIds,
          })
          .from(messages)
          .where(and(...noteFilters))
          .orderBy(asc(messages.id))
          .limit(MAX_NOTES_PER_STEP);

        if (noteRows.length === 0) {
          moreNotesLikely = false;
          break;
        }

        for (const row of noteRows) {
          const currentHtml = row.bodyHtml || "";
          const rewritten = userMatcher.rewriteNoteMentionsSilently(currentHtml);
          const existingIds = Array.isArray(row.mentionedUserIds)
            ? row.mentionedUserIds
            : [];
          const mergedIds = Array.from(
            new Set([...existingIds, ...rewritten.mentionedUserIds])
          );

          if (
            rewritten.bodyHtml !== currentHtml ||
            mergedIds.length > existingIds.length
          ) {
            await db
              .update(messages)
              .set({
                bodyHtml: rewritten.bodyHtml,
                mentionedUserIds: mergedIds,
              })
              .where(eq(messages.id, row.id));
            progress.mentionsLinkedCount += Math.max(
              0,
              mergedIds.length - existingIds.length
            );
          }

          state.lastNoteId = row.id;
        }

        moreNotesLikely = noteRows.length === MAX_NOTES_PER_STEP;
        if (moreNotesLikely && Date.now() - stepStartedAt >= MAX_STEP_MS) {
          await requeueNextStep();
          return;
        }
      }
    }

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: userId,
      action: "helpscout.assignments_relinked",
      entityType: "migration",
      metadata: {
        matchedTeamMembersCount: progress.matchedTeamMembersCount,
        assignedConversationsCount: progress.assignedConversationsCount,
        messagesAttributedCount: progress.messagesAttributedCount,
        mentionsLinkedCount: progress.mentionsLinkedCount,
        tagsLinkedCount: progress.tagsLinkedCount,
        syncMissingTags,
        overwriteExistingAssignees,
      },
    });

    const summaryMessage = `Re-link complete! Matched ${progress.matchedTeamMembersCount} team member(s): updated ${progress.assignedConversationsCount.toLocaleString()} conversation assignment(s), attributed ${progress.messagesAttributedCount.toLocaleString()} agent reply/note author(s), linked ${progress.mentionsLinkedCount.toLocaleString()} internal note @mention(s)${syncMissingTags ? `, and added ${progress.tagsLinkedCount.toLocaleString()} missing tag(s)` : ""}.`;

    progress.phase = "completed";
    progress.percent = 100;
    progress.message = summaryMessage;
    progress.summaryMessage = summaryMessage;
    await persistMigrationJob("completed", true);
    await persistBackgroundState();
  } catch (err: any) {
    const errMsg = err?.message || "Help Scout team assignment re-link failed.";
    console.error("[HelpScout Relink D1 Runner Error]", err);
    pushErrorLog(errMsg);
    progress.phase = "failed";
    progress.message = errMsg;
    await persistMigrationJob("failed", true);
    await persistBackgroundState({
      status: "failed",
      lastError: errMsg.slice(0, 1000),
    });
  }
}

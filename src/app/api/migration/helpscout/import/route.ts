import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { getTenantDb } from "@/db";
import {
  attachments,
  conversations,
  conversationTags,
  customerCompanies,
  customerEmails,
  customers,
  customFields,
  mailboxes,
  messages,
  tags,
  teamMembers,
  teams,
  users,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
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
} from "@/lib/migration/helpscout/member-matcher";

export const maxDuration = 60; // Vercel Hobby tier max duration (60s)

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

    // Resolve per-mailbox mappings (Help Scout mailboxId -> HelpDesk mailboxId)
    const rawMappingEntries = Object.entries(mailboxMappings || {}).filter(
      ([hsId, localId]) => Boolean(hsId?.trim() && localId?.trim())
    );

    const orgMailboxes = await db
      .select({ id: mailboxes.id, name: mailboxes.name })
      .from(mailboxes)
      .where(eq(mailboxes.organizationId, orgId));
    const orgMailboxNameById = new Map(orgMailboxes.map((m) => [m.id, m.name]));

    let resolvedMailboxPairs: Array<{ hsMailboxId: string; localMailboxId: string }> = [];
    let legacyFallbackMailboxId: string | undefined;

    if (rawMappingEntries.length > 0) {
      for (const [hsId, localId] of rawMappingEntries) {
        if (!orgMailboxNameById.has(localId)) {
          return NextResponse.json(
            { error: `Invalid destination mailbox mapping selected for Help Scout mailbox ${hsId}.` },
            { status: 400 }
          );
        }
        resolvedMailboxPairs.push({
          hsMailboxId: hsId.trim(),
          localMailboxId: localId.trim(),
        });
      }
    } else if (destinationMailboxId && orgMailboxNameById.has(destinationMailboxId)) {
      legacyFallbackMailboxId = destinationMailboxId;
    } else if (!mailboxMappings && orgMailboxes.length > 0) {
      legacyFallbackMailboxId = orgMailboxes[0].id;
    }

    if (resolvedMailboxPairs.length === 0 && !legacyFallbackMailboxId) {
      return NextResponse.json(
        { error: "Please map at least one Help Scout mailbox to a HelpDesk mailbox (or create a mailbox first)." },
        { status: 400 }
      );
    }

    const token = await getHelpScoutAccessToken(appId, appSecret);

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const emit = (data: Record<string, unknown>) => {
          controller.enqueue(encoder.encode(JSON.stringify(data) + "\n"));
        };

        try {
          const storage = getStorageAdapter();
          const summary = {
            teamsImported: 0,
            tagsImported: 0,
            customFieldsImported: 0,
            companiesImported: 0,
            customersImported: 0,
            conversationsImported: 0,
            assignedConversationsCount: 0,
            matchedTeamMembersCount: 0,
            messagesImported: 0,
            notesImported: 0,
            mentionsLinkedCount: 0,
            attachmentsImported: 0,
            perMailbox: {} as Record<
              string,
              { name: string; conversations: number; messages: number; notes: number }
            >,
          };

          emit({
            type: "progress",
            percent: 5,
            message: "Matching Help Scout agents against your HelpDesk team emails...",
          });

          const [orgMemberLookup, hsUsers] = await Promise.all([
            loadOrgMemberEmailLookup(orgId),
            fetchHelpScoutUsers(token),
          ]);
          const userMatcher = buildHelpScoutUserMatcher(orgMemberLookup, hsUsers);
          summary.matchedTeamMembersCount = userMatcher.matchedMembersCount;

          emit({
            type: "progress",
            percent: 12,
            message: `Matched ${userMatcher.matchedMembersCount} team member(s) by email. Syncing Help Scout tags...`,
          });

          // Sync Global Tags (with colors)
          const tagSlugToId = new Map<string, string>();
          const existingLocalTags = await db
            .select({ id: tags.id, slug: tags.slug })
            .from(tags)
            .where(eq(tags.organizationId, orgId));
          for (const t of existingLocalTags) {
            tagSlugToId.set(t.slug, t.id);
          }

          const tagsPage1 = await helpScoutFetch<any>("/tags?page=1", token).catch(
            () => ({})
          );
          const allHsTags: any[] = [...(tagsPage1._embedded?.tags || [])];
          const tagTotalPages = tagsPage1.page?.totalPages || 1;
          for (let tp = 2; tp <= tagTotalPages; tp++) {
            await sleep(100);
            const nextTagPage = await helpScoutFetch<any>(
              `/tags?page=${tp}`,
              token
            ).catch(() => ({}));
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
                summary.tagsImported++;
              }
            }
          }

          emit({
            type: "progress",
            percent: 20,
            message: "Fetching Help Scout conversations...",
          });

          // 5. Fetch Conversations in Scope (per mapped Help Scout mailbox)
          const cutoffIso = getRolling7DaysCutoffIso();
          const allRawConvs: Array<{ conv: any; targetMailboxId: string }> = [];

          if (resolvedMailboxPairs.length > 0) {
            for (const pair of resolvedMailboxPairs) {
              const filterQuery =
                scope === "7days"
                  ? `/conversations?mailbox=${encodeURIComponent(pair.hsMailboxId)}&status=all&modifiedSince=${encodeURIComponent(cutoffIso)}&pageSize=50`
                  : `/conversations?mailbox=${encodeURIComponent(pair.hsMailboxId)}&status=all&pageSize=50`;

              const firstPage = await helpScoutFetch<any>(`${filterQuery}&page=1`, token);
              const totalPages = firstPage.page?.totalPages || 1;
              for (const c of firstPage._embedded?.conversations || []) {
                allRawConvs.push({ conv: c, targetMailboxId: pair.localMailboxId });
              }
              for (let page = 2; page <= totalPages; page++) {
                await sleep(120);
                const nextPage = await helpScoutFetch<any>(
                  `${filterQuery}&page=${page}`,
                  token
                );
                for (const c of nextPage._embedded?.conversations || []) {
                  allRawConvs.push({ conv: c, targetMailboxId: pair.localMailboxId });
                }
              }
            }
          } else {
            const filterQuery =
              scope === "7days"
                ? `/conversations?status=all&modifiedSince=${encodeURIComponent(cutoffIso)}&pageSize=50`
                : `/conversations?status=all&pageSize=50`;

            const firstPage = await helpScoutFetch<any>(`${filterQuery}&page=1`, token);
            const totalPages = firstPage.page?.totalPages || 1;
            for (const c of firstPage._embedded?.conversations || []) {
              allRawConvs.push({ conv: c, targetMailboxId: legacyFallbackMailboxId! });
            }
            for (let page = 2; page <= totalPages; page++) {
              await sleep(120);
              const nextPage = await helpScoutFetch<any>(
                `${filterQuery}&page=${page}`,
                token
              );
              for (const c of nextPage._embedded?.conversations || []) {
                allRawConvs.push({ conv: c, targetMailboxId: legacyFallbackMailboxId! });
              }
            }
          }

          // Track caches for companies & customers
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

          // Determine current max ticket number in tenant to avoid collisions
          const [maxNumRow] = await db
            .select({
              maxNum: sql<number>`coalesce(max(${conversations.number}), 1000)`,
            })
            .from(conversations)
            .where(eq(conversations.organizationId, orgId));
          let nextFallbackNumber = (maxNumRow?.maxNum || 1000) + 1;

          // 6. Process each conversation + enrich company/customer + import threads
          for (let i = 0; i < allRawConvs.length; i++) {
            const { conv: c, targetMailboxId } = allRawConvs[i];
            const convExtId = String(c.id);
            if (!summary.perMailbox[targetMailboxId]) {
              summary.perMailbox[targetMailboxId] = {
                name: orgMailboxNameById.get(targetMailboxId) || targetMailboxId,
                conversations: 0,
                messages: 0,
                notes: 0,
              };
            }
            const mbBucket = summary.perMailbox[targetMailboxId];

            emit({
              type: "progress",
              percent: 22 + Math.round((i / Math.max(1, allRawConvs.length)) * 75),
              message: `Importing ticket #${c.number} (${i + 1}/${allRawConvs.length})...`,
            });

            // Resolve Customer & Company
            const custObj = c.primaryCustomer || c.customer;
            const custEmail = (custObj?.email || "").toLowerCase().trim();
            let localCustomerId = custEmail
              ? customerByEmail.get(custEmail)
              : undefined;

            if (custEmail && !localCustomerId) {
              let fullCust: any = null;
              if (custObj?.id) {
                await sleep(80);
                fullCust = await helpScoutFetch<any>(
                  `/customers/${custObj.id}`,
                  token
                ).catch(() => null);
              }

              // Resolve Company
              let companyId: string | null = null;
              let companyName: string | null = null;

              if (fullCust?.organizationId) {
                const orgExtId = String(fullCust.organizationId);
                if (companyByExtId.has(orgExtId)) {
                  const cached = companyByExtId.get(orgExtId)!;
                  companyId = cached.id;
                  companyName = cached.name;
                } else {
                  await sleep(80);
                  const hsOrg = await helpScoutFetch<any>(
                    `/organizations/${orgExtId}`,
                    token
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
                      .returning({ id: customerCompanies.id, name: customerCompanies.name });
                    if (insertedComp) {
                      companyId = insertedComp.id;
                      companyName = insertedComp.name;
                      companyByExtId.set(orgExtId, insertedComp);
                      summary.companiesImported++;
                    }
                  }
                }
              }

              // Domain fallback for company if no Help Scout organizationId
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
                    const derivedName =
                      base.charAt(0).toUpperCase() + base.slice(1);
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
                      .returning({ id: customerCompanies.id, name: customerCompanies.name });
                    if (insertedComp) {
                      companyId = insertedComp.id;
                      companyName = insertedComp.name;
                      companyByDomain.set(domain, insertedComp);
                      summary.companiesImported++;
                    }
                  }
                }
              }

              const firstName =
                fullCust?.firstName || custObj?.first || null;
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
                    (fullCust?.photoUrl || custObj?.photoUrl)?.slice(0, 512) ||
                    null,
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
                summary.customersImported++;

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

            if (!existingConv) {
              // Check ticket number availability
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
                summary.assignedConversationsCount++;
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
              summary.conversationsImported++;
              mbBucket.conversations++;
            }

            if (existingConv) {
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
                    summary.tagsImported++;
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

              // Fetch & Import Threads (Messages, Internal Notes & Line Items) with full pagination
              await sleep(90);
              const threadsPage1 = await helpScoutFetch<any>(
                `/conversations/${c.id}/threads?page=1`,
                token
              ).catch(() => ({ _embedded: { threads: [] } }));
              const allRawThreads: any[] = [
                ...(threadsPage1._embedded?.threads || []),
              ];
              const threadTotalPages = threadsPage1.page?.totalPages || 1;
              for (let thPage = 2; thPage <= threadTotalPages; thPage++) {
                await sleep(80);
                const nextThreadsPage = await helpScoutFetch<any>(
                  `/conversations/${c.id}/threads?page=${thPage}`,
                  token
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
                  summary.mentionsLinkedCount += noteMentions.mentionedUserIds.length;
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
                    actionType: t.type === "lineitem" ? t.action?.type || "activity" : null,
                    actionData: t.type === "lineitem" ? t.action || null : null,
                    hasAttachments: threadAttachments.length > 0,
                    isFirst: tIdx === 0,
                    externalSource: "helpscout",
                    externalId: msgExtId,
                    createdAt: t.createdAt ? new Date(t.createdAt) : new Date(),
                  })
                  .returning({ id: messages.id });

                summary.messagesImported++;
                mbBucket.messages++;
                if (msgType === "internal_note") {
                  summary.notesImported++;
                  mbBucket.notes++;
                }

                // Download & store binary attachments via /v2/conversations/{id}/attachments/{attId}/data
                if (insertedMsg && threadAttachments.length > 0) {
                  let anyAttSaved = false;
                  for (const att of threadAttachments) {
                    if (!att?.id) continue;
                    await sleep(70);
                    try {
                      const attData = await helpScoutFetch<{ data?: string }>(
                        `/conversations/${c.id}/attachments/${att.id}/data`,
                        token
                      );
                      if (!attData?.data) continue;
                      const buffer = Buffer.from(attData.data, "base64");
                      const fileName = (att.filename || `attachment-${att.id}`).slice(0, 255);
                      const storageKey = buildStorageKey(orgId, fileName);
                      await storage.upload(storageKey, buffer);

                      await db.insert(attachments).values({
                        organizationId: orgId,
                        conversationId: existingConv.id,
                        messageId: insertedMsg.id,
                        fileName,
                        mimeType: (att.mimeType || "application/octet-stream").slice(0, 128),
                        sizeBytes: buffer.length || Number(att.size) || 0,
                        storageKey,
                        contentId: att.cid || null,
                        isInline: Boolean(att.cid),
                        isPublic: false,
                        uploadedByUserId: senderUserId,
                      });
                      summary.attachmentsImported++;
                      anyAttSaved = true;
                    } catch (attErr: any) {
                      console.warn(
                        `[HelpScout Import] Failed attachment ${att.id} on conv ${c.id}:`,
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
            }

            emit({
              type: "progress",
              percent: 25 + Math.round(((i + 1) / allRawConvs.length) * 73),
              message: `Imported ${i + 1}/${allRawConvs.length} conversations (${summary.messagesImported} threads, ${summary.notesImported} notes, ${summary.attachmentsImported} files)...`,
            });
          }

          emit({
            type: "complete",
            summary,
            message: `Import complete across ${Object.keys(summary.perMailbox).length || 1} mailbox(es)! ${summary.conversationsImported} conversations (${summary.assignedConversationsCount} assigned to matched teammates), ${summary.messagesImported} messages (${summary.notesImported} internal notes, ${summary.mentionsLinkedCount} @mentions linked), ${summary.attachmentsImported} attachments, ${summary.customersImported} contacts, and ${summary.companiesImported} companies imported.`,
          });
        } catch (err: any) {
          console.error("[HelpScout Import Stream Error]", err);
          emit({
            type: "error",
            error: err?.message || "Help Scout import failed.",
          });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson",
        "Transfer-Encoding": "chunked",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  } catch (error: any) {
    console.error("[HelpScout Import API] Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to start Help Scout import." },
      { status: 400 }
    );
  }
}

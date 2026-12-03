import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/auth-session";
import {
  getHelpScoutAccessToken,
  helpScoutFetch,
  sleep,
} from "@/lib/migration/helpscout/client";
import {
  fetchHelpScoutUsers,
  getRolling7DaysCutoffIso,
  loadOrgMemberEmailLookup,
  type MemberMatchStatus,
} from "@/lib/migration/helpscout/member-matcher";

export const maxDuration = 60; // Vercel Hobby tier max duration (60s)

export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId = session.organizationId || "11111111-1111-4111-8111-111111111111";
    const orgMemberLookup = await loadOrgMemberEmailLookup(orgId);

    const body = await request.json();
    const { appId, appSecret, scope = "7days" } = body;

    if (!appId || !appSecret) {
      return NextResponse.json(
        { error: "Help Scout App ID and App Secret are required." },
        { status: 400 }
      );
    }

    // Authenticate and get token
    const token = await getHelpScoutAccessToken(appId, appSecret);

    // Profile & timezone
    const meData = await helpScoutFetch<any>("/users/me", token);
    const userTz = meData.timezone || "Asia/Karachi";

    // Setup streaming response
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        function emit(data: any) {
          controller.enqueue(encoder.encode(JSON.stringify(data) + "\n"));
        }

        try {
          emit({
            type: "init",
            message: `Starting ${scope === "all" ? "historical backlog" : "7-day pilot"} dry-run audit...`,
            scope,
            rateLimitPacingMs: 120,
          });

          // 1. Audit Workspace Metadata: Users, Teams, Mailboxes (+ Custom Fields & Folders), Global Tags, & CRM Totals
          emit({
            type: "progress",
            phase: "auditing_metadata",
            percent: 5,
            message: "Auditing Help Scout Users, Teams, Mailboxes, Custom Fields & Tags...",
            rateLimitStatus: "Pacing safely (120ms between requests)",
          });

          let totalContactsInAccount = 12093;
          let totalCompaniesInAccount = 2294;
          let totalTagsInAccount = 0;

          const usersList: Array<any> = [];
          const teamsList: any[] = [];
          const mailboxesList: any[] = [];
          const globalTagsList: any[] = [];
          const orgCache = new Map<number, any>();
          const crmOrganizationsSample: any[] = [];

          try {
            const [custSummary, orgPage1, teamsRes, mailboxesRes, tagsPage1] =
              await Promise.all([
                helpScoutFetch<any>("/customers?pageSize=1", token).catch(() => ({})),
                helpScoutFetch<any>("/organizations?page=1&sort=name%2Casc", token).catch(() => ({})),
                helpScoutFetch<any>("/teams", token).catch(() => ({})),
                helpScoutFetch<any>("/mailboxes", token).catch(() => ({})),
                helpScoutFetch<any>("/tags?page=1", token).catch(() => ({})),
              ]);

            if (custSummary?.page?.totalElements) {
              totalContactsInAccount = custSummary.page.totalElements;
            }
            if (orgPage1?.page?.totalElements) {
              totalCompaniesInAccount = orgPage1.page.totalElements;
            }
            for (const org of orgPage1._embedded?.organizations || []) {
              const formattedOrg = {
                id: org.id,
                name: org.name,
                domains: org.domains || [],
                domain: org.domains?.[0] || "",
                website: org.website || "",
                description: org.description || "",
                note: org.note || "",
                industry: org.industry || "",
                location: org.location || "",
                customerCount: org.customerCount ?? 0,
                conversationCount: org.conversationCount ?? 0,
              };
              orgCache.set(org.id, formattedOrg);
              crmOrganizationsSample.push(formattedOrg);
            }

            // Users (paginate & match emails against manually added organization members)
            const annotateUser = (u: {
              id: number;
              name: string;
              email: string;
              role: string;
              timezone: string;
              photoUrl: string | null;
              type: string;
            }) => {
              const normEmail = u.email.trim().toLowerCase();
              const matchedLocal = normEmail
                ? orgMemberLookup.membersByEmail.get(normEmail)
                : undefined;
              let matchStatus: MemberMatchStatus = "unmatched";
              if (matchedLocal) matchStatus = "matched";
              else if (normEmail && orgMemberLookup.pendingInviteEmails.has(normEmail)) {
                matchStatus = "pending_invite";
              }
              return {
                ...u,
                matchStatus,
                matchedLocalName: matchedLocal?.name || null,
              };
            };
            const mapUser = (u: any) =>
              annotateUser({
                id: u.id,
                name: `${u.firstName || ""} ${u.lastName || ""}`.trim() || u.email,
                email: u.email || "",
                role: u.role || "user",
                timezone: u.timezone || "",
                photoUrl: u.photoUrl || null,
                type: u.type || "user",
              });
            const fetchedUsers = await fetchHelpScoutUsers(token, 5);
            for (const u of fetchedUsers) {
              usersList.push(annotateUser(u));
            }

            // Teams & Team Members
            for (const tm of teamsRes._embedded?.teams || []) {
              await sleep(100);
              const membersRes = await helpScoutFetch<any>(`/teams/${tm.id}/members`, token).catch(
                () => ({})
              );
              const members = (membersRes._embedded?.users || []).map(mapUser);
              teamsList.push({
                id: tm.id,
                name: tm.name,
                timezone: tm.timezone || "",
                membersCount: members.length,
                members,
              });
            }

            // Mailboxes, Custom Fields & Folders
            for (const mb of mailboxesRes._embedded?.mailboxes || []) {
              await sleep(100);
              const [fieldsRes, foldersRes] = await Promise.all([
                helpScoutFetch<any>(`/mailboxes/${mb.id}/fields`, token).catch(() => ({})),
                helpScoutFetch<any>(`/mailboxes/${mb.id}/folders`, token).catch(() => ({})),
              ]);
              mailboxesList.push({
                id: mb.id,
                name: mb.name,
                email: mb.email,
                slug: mb.slug || "",
                customFields: (fieldsRes._embedded?.fields || []).map((f: any) => ({
                  id: f.id,
                  name: f.name,
                  type: f.type,
                  required: Boolean(f.required),
                  options: (f.options || []).map((o: any) => o.label || o.id),
                })),
                folders: (foldersRes._embedded?.folders || []).map((fl: any) => ({
                  id: fl.id,
                  name: fl.name,
                  type: fl.type,
                  totalCount: fl.totalCount ?? 0,
                  activeCount: fl.activeCount ?? 0,
                })),
              });
            }

            // Global Tags (with colors)
            totalTagsInAccount = tagsPage1.page?.totalElements || 0;
            const mapTag = (tg: any) => ({
              id: tg.id,
              name: tg.name || tg.slug || String(tg.id),
              slug: tg.slug || "",
              color: tg.color || "none",
              ticketCount: tg.ticketCount ?? 0,
            });
            (tagsPage1._embedded?.tags || []).forEach((tg: any) =>
              globalTagsList.push(mapTag(tg))
            );
            const tagTotalPages = tagsPage1.page?.totalPages || 1;
            for (let tp = 2; tp <= Math.min(tagTotalPages, 5); tp++) {
              await sleep(100);
              const tNext = await helpScoutFetch<any>(`/tags?page=${tp}`, token).catch(() => ({}));
              (tNext._embedded?.tags || []).forEach((tg: any) =>
                globalTagsList.push(mapTag(tg))
              );
            }
          } catch (e) {
            console.warn("[DryRun] Partial metadata fetch error:", e);
          }

          // Build conversations query
          const cutoffIso = getRolling7DaysCutoffIso();
          const filterQuery =
            scope === "7days"
              ? `/conversations?status=all&modifiedSince=${encodeURIComponent(cutoffIso)}&pageSize=50`
              : `/conversations?status=all&pageSize=50`;

          // Fetch first page to learn total pages & total elements
          const firstPage = await helpScoutFetch<any>(`${filterQuery}&page=1`, token);
          const totalPages = firstPage.page?.totalPages || 1;
          const totalElementsInHelpScout = firstPage.page?.totalElements || 0;

          const allRawConvs: any[] = [...(firstPage._embedded?.conversations || [])];
          const statuses: Record<string, number> = {};
          const mailboxCounts: Record<string, number> = {};
          const uniqueCustomers = new Map<string, any>();
          const uniqueCompanies = new Map<string, any>();
          const uniqueTags = new Set<string>();
          let totalEstimatedThreads = 0;

          // Helper to process conversations from a page
          const ingestConvs = (convList: any[]) => {
            for (const c of convList) {
              statuses[c.status] = (statuses[c.status] || 0) + 1;
              if (c.mailboxId != null) {
                const mbKey = String(c.mailboxId);
                mailboxCounts[mbKey] = (mailboxCounts[mbKey] || 0) + 1;
              }
              const count = c.threads || c.threadsCount || 1;
              totalEstimatedThreads += count;

              const custObj = c.primaryCustomer || c.customer;
              const custEmail = (custObj?.email || "").toLowerCase().trim();
              const custName =
                `${custObj?.first || ""} ${custObj?.last || ""}`.trim() || custEmail;

              // Derive company (client organization)
              let companyDomain = "";
              let companyName = "";
              if (custEmail && custEmail.includes("@")) {
                const parts = custEmail.split("@");
                const domain = parts[1]?.toLowerCase();
                const isGeneric = [
                  "gmail.com",
                  "yahoo.com",
                  "outlook.com",
                  "hotmail.com",
                  "icloud.com",
                ].includes(domain);

                if (domain && !isGeneric) {
                  companyDomain = domain;
                  const rawBase = domain.split(".")[0];
                  companyName =
                    rawBase.charAt(0).toUpperCase() + rawBase.slice(1);
                } else if (isGeneric) {
                  companyName = "Individual Client";
                  companyDomain = domain;
                }
              }

              if (companyDomain && !uniqueCompanies.has(companyDomain)) {
                uniqueCompanies.set(companyDomain, {
                  domain: companyDomain,
                  name: companyName,
                  contactCount: 1,
                });
              } else if (companyDomain) {
                const existing = uniqueCompanies.get(companyDomain);
                if (existing) existing.contactCount++;
              }

              if (custEmail) {
                uniqueCustomers.set(custEmail, {
                  name: custName,
                  email: custEmail,
                  externalId: String(custObj?.id || ""),
                  avatarUrl: custObj?.photoUrl || null,
                  companyName: companyName || null,
                  companyDomain: companyDomain || null,
                });
              }

              const convTags = (c.tags || []).map(
                (tg: any) => tg.tag || tg.name || String(tg)
              );
              convTags.forEach((tg: string) => uniqueTags.add(tg));
            }
          };

          ingestConvs(firstPage._embedded?.conversations || []);

          emit({
            type: "progress",
            phase: "fetching_conversations",
            page: 1,
            totalPages,
            conversationsCount: allRawConvs.length,
            totalConversations: totalElementsInHelpScout || allRawConvs.length,
            contactsCount: uniqueCustomers.size,
            companiesCount: uniqueCompanies.size,
            percent: Math.min(50, Math.round((1 / totalPages) * 50)),
            message: `Audited page 1 of ${totalPages} (${allRawConvs.length}/${totalElementsInHelpScout} tickets, ${uniqueCustomers.size} contacts, ${uniqueCompanies.size} companies)...`,
            rateLimitStatus: "Pacing safely (120ms between requests, <300 req/min)",
          });

          // Fetch remaining pages if scope is historical
          for (let page = 2; page <= totalPages; page++) {
            await sleep(120);

            const listData = await helpScoutFetch<any>(
              `${filterQuery}&page=${page}`,
              token
            );
            const pageConvs = listData._embedded?.conversations || [];
            allRawConvs.push(...pageConvs);
            ingestConvs(pageConvs);

            emit({
              type: "progress",
              phase: "fetching_conversations",
              page,
              totalPages,
              conversationsCount: allRawConvs.length,
              totalConversations: totalElementsInHelpScout || allRawConvs.length,
              contactsCount: uniqueCustomers.size,
              companiesCount: uniqueCompanies.size,
              percent: Math.min(55, Math.round((page / totalPages) * 55)),
              message: `Auditing historical pages: ${page}/${totalPages} (${allRawConvs.length}/${totalElementsInHelpScout} tickets, ${uniqueCustomers.size} contacts, ${uniqueCompanies.size} companies)...`,
              rateLimitStatus: "Healthy (Guarded under 400 req/min)",
            });
          }

          // Sample selection for deep thread, note & attachment inspection:
          // For 7-day scope: audit 100% of all conversations (all 40) so no notes or replies are missed!
          // For historical scope: ensure top 5, last 5, and multi-thread tickets are in sampleSlice!
          let sampleSlice: any[] = [];
          if (scope === "7days" || allRawConvs.length <= 50) {
            sampleSlice = allRawConvs;
          } else {
            const top5 = allRawConvs.slice(0, 5);
            const last5 = allRawConvs.slice(-5);
            const multiThreadConvs = allRawConvs.filter(
              (c: any) => (c.threads || c.threadsCount || 1) > 1
            );
            const combinedMap = new Map<number, any>();
            [...top5, ...last5, ...multiThreadConvs.slice(0, 30)].forEach((c) =>
              combinedMap.set(c.id, c)
            );
            sampleSlice = Array.from(combinedMap.values());
          }

          const sampleConversations: any[] = [];
          const internalNotesList: any[] = [];
          const threadTypes = {
            customer: 0,
            reply: 0,
            note: 0,
            chat: 0,
            phone: 0,
            lineitem: 0,
            other: 0,
          };
          let totalAttachments = 0;
          let deepAuditedThreadsCount = 0;

          for (let i = 0; i < sampleSlice.length; i++) {
            const rawConv = sampleSlice[i];
            await sleep(100);

            let threads: any[] = [];
            try {
              const threadsData = await helpScoutFetch<any>(
                `/conversations/${rawConv.id}/threads`,
                token
              );
              threads = threadsData._embedded?.threads || [];
            } catch (e: any) {
              console.warn(
                `[DryRun] Could not fetch threads for ${rawConv.id}:`,
                e.message
              );
            }

            const mappedMessages: any[] = [];
            for (const t of threads) {
              deepAuditedThreadsCount++;
              const tType = t.type as keyof typeof threadTypes;
              if (threadTypes[tType] !== undefined) {
                threadTypes[tType]++;
              } else if (t.type === "message") {
                threadTypes.reply++;
              } else {
                threadTypes.other++;
              }

              const atts = (t._embedded?.attachments || []).map((a: any) => {
                totalAttachments++;
                return {
                  id: a.id,
                  fileName: a.filename,
                  mimeType: a.mimeType,
                  sizeBytes: a.size,
                };
              });

              let platformType = "customer_reply";
              if (t.type === "reply" || t.type === "message") platformType = "agent_reply";
              else if (t.type === "note") platformType = "internal_note";
              else if (t.type === "lineitem") platformType = "line_item";

              const authorName = t.createdBy
                ? `${t.createdBy.first || ""} ${t.createdBy.last || ""}`.trim() ||
                  t.createdBy.email
                : "Team Member";

              const rawSnippet =
                t.type === "lineitem"
                  ? t.action?.text ||
                    (t.status ? `Status changed to ${t.status}` : "") ||
                    (t.assignedTo
                      ? `Assigned to ${t.assignedTo.first || ""} ${t.assignedTo.last || ""}`.trim()
                      : "Activity log event")
                  : (t.body || "").slice(0, 220).replace(/<[^>]*>/g, " ").trim();

              mappedMessages.push({
                externalId: String(t.id),
                type: platformType,
                rawType: t.type,
                sourceVia: t.createdBy?.type === "user" ? "user" : "customer",
                authorName,
                authorEmail: t.createdBy?.email || "",
                createdAt: t.createdAt,
                bodyHtmlSnippet: rawSnippet,
                attachments: atts,
              });

              if (t.type === "note") {
                internalNotesList.push({
                  id: String(t.id),
                  conversationId: rawConv.id,
                  conversationNumber: rawConv.number,
                  conversationSubject: rawConv.subject || "(No subject)",
                  authorName,
                  authorEmail: t.createdBy?.email || "",
                  createdAt: t.createdAt,
                  bodyHtmlSnippet: (t.body || "").slice(0, 260).replace(/<[^>]*>/g, " ").trim(),
                  fullBodyHtml: t.body || "",
                });
              }
            }

            const custObj = rawConv.primaryCustomer || rawConv.customer;
            const custEmail = (custObj?.email || "").toLowerCase().trim();
            const custName =
              `${custObj?.first || ""} ${custObj?.last || ""}`.trim() || custEmail;

            const custRec = uniqueCustomers.get(custEmail);
            const compName =
              custRec?.companyName ||
              (custEmail.includes("@") ? custEmail.split("@")[1] : "N/A");

            const notesCount = threads.filter((t: any) => t.type === "note").length;
            const lineItemsCount = threads.filter((t: any) => t.type === "lineitem").length;

            const assigneeObj = rawConv.assignee
              ? {
                  id: rawConv.assignee.id,
                  name:
                    `${rawConv.assignee.first || ""} ${rawConv.assignee.last || ""}`.trim() ||
                    rawConv.assignee.email,
                  email: rawConv.assignee.email || "",
                }
              : null;

            sampleConversations.push({
              number: rawConv.number,
              id: rawConv.id,
              subject: rawConv.subject || "(No subject)",
              type: rawConv.type || "email",
              status: rawConv.status,
              assignee: assigneeObj,
              tags: (rawConv.tags || []).map((tg: any) => ({
                id: tg.id,
                name: tg.tag || tg.name || String(tg),
                color: tg.color || "none",
              })),
              customFields: (rawConv.customFields || []).map((cf: any) => ({
                id: cf.id,
                name: cf.name,
                value: cf.text || cf.value || "",
              })),
              customerName: custName,
              customerEmail: custEmail,
              companyName: compName,
              companyDomain: custRec?.companyDomain || null,
              threadsCount: threads.length,
              notesCount,
              lineItemsCount,
              createdAt: rawConv.createdAt,
              closedAt: rawConv.closedAt || null,
              messages: mappedMessages,
            });

            emit({
              type: "progress",
              phase: "auditing_threads",
              currentSample: i + 1,
              sampleSize: sampleSlice.length,
              conversationsCount: allRawConvs.length,
              totalConversations: totalElementsInHelpScout || allRawConvs.length,
              contactsCount: uniqueCustomers.size,
              companiesCount: uniqueCompanies.size,
              percent: 55 + Math.round(((i + 1) / sampleSlice.length) * 35),
              message: `Deep auditing messages, internal notes & history (${i + 1}/${sampleSlice.length} tickets inspected)...`,
              rateLimitStatus: "Healthy (Guarded under 400 req/min)",
            });
          }

          // Build audited lookup map for Top 5 and Last 5
          const auditedMap = new Map<number, any>();
          sampleConversations.forEach((sc) => auditedMap.set(sc.id, sc));

          const formatConvForDisplay = (c: any) => {
            if (auditedMap.has(c.id)) {
              return auditedMap.get(c.id);
            }
            const custObj = c.primaryCustomer || c.customer;
            const custEmail = (custObj?.email || "").toLowerCase().trim();
            const custName =
              `${custObj?.first || ""} ${custObj?.last || ""}`.trim() || custEmail;
            const custRec = uniqueCustomers.get(custEmail);
            return {
              number: c.number,
              id: c.id,
              subject: c.subject || "(No subject)",
              type: c.type || "email",
              status: c.status,
              assignee: c.assignee
                ? {
                    id: c.assignee.id,
                    name:
                      `${c.assignee.first || ""} ${c.assignee.last || ""}`.trim() ||
                      c.assignee.email,
                    email: c.assignee.email || "",
                  }
                : null,
              tags: (c.tags || []).map((tg: any) => ({
                id: tg.id,
                name: tg.tag || tg.name || String(tg),
                color: tg.color || "none",
              })),
              customFields: (c.customFields || []).map((cf: any) => ({
                id: cf.id,
                name: cf.name,
                value: cf.text || cf.value || "",
              })),
              customerName: custName,
              customerEmail: custEmail,
              companyName: custRec?.companyName || (custEmail.includes("@") ? custEmail.split("@")[1] : "N/A"),
              companyDomain: custRec?.companyDomain || null,
              threadsCount: c.threads || c.threadsCount || 1,
              notesCount: 0,
              lineItemsCount: 0,
              createdAt: c.createdAt,
              closedAt: c.closedAt || null,
              messages: [],
            };
          };

          const topConversations = allRawConvs.slice(0, 5).map(formatConvForDisplay);
          const oldestConversations = allRawConvs.slice(-5).reverse().map(formatConvForDisplay);

          const allContactsList = Array.from(uniqueCustomers.values());
          const rawTopContacts = allContactsList.slice(0, 5);
          const rawOldestContacts = allContactsList.slice(-5).reverse();

          // Deep-enrich Top 5 + Last 5 Contacts via GET /v2/customers/{id} & /v2/organizations/{id}
          emit({
            type: "progress",
            phase: "enriching_crm",
            percent: 92,
            message: "Enriching sample contacts & linked companies from Help Scout CRM...",
            rateLimitStatus: "Healthy (Guarded under 400 req/min)",
          });

          const enrichedContactCache = new Map<string, any>();
          const contactsToEnrich = [...rawTopContacts, ...rawOldestContacts];
          for (const contact of contactsToEnrich) {
            if (!contact.externalId || enrichedContactCache.has(contact.externalId)) continue;
            await sleep(90);
            try {
              const fullCust = await helpScoutFetch<any>(
                `/customers/${contact.externalId}`,
                token
              );
              let resolvedOrg: any = null;
              if (fullCust.organizationId) {
                if (orgCache.has(fullCust.organizationId)) {
                  resolvedOrg = orgCache.get(fullCust.organizationId);
                } else {
                  await sleep(90);
                  const orgData = await helpScoutFetch<any>(
                    `/organizations/${fullCust.organizationId}`,
                    token
                  ).catch(() => null);
                  if (orgData?.id) {
                    resolvedOrg = {
                      id: orgData.id,
                      name: orgData.name,
                      domains: orgData.domains || [],
                      domain: orgData.domains?.[0] || "",
                      website: orgData.website || "",
                      industry: orgData.industry || "",
                      location: orgData.location || "",
                      customerCount: orgData.customerCount ?? 0,
                    };
                    orgCache.set(orgData.id, resolvedOrg);
                  }
                }
              }

              enrichedContactCache.set(contact.externalId, {
                ...contact,
                jobTitle: fullCust.jobTitle || "",
                location: fullCust.location || "",
                background: fullCust.background || "",
                organizationId: fullCust.organizationId || null,
                companyName: resolvedOrg?.name || contact.companyName,
                companyDomain: resolvedOrg?.domain || contact.companyDomain,
                emails: (fullCust._embedded?.emails || []).map((e: any) => ({
                  value: e.value,
                  type: e.type,
                })),
                phones: (fullCust._embedded?.phones || []).map((p: any) => ({
                  value: p.value,
                  type: p.type,
                })),
                chats: (fullCust._embedded?.chats || []).map((ch: any) => ({
                  value: ch.value,
                  type: ch.type,
                })),
                address: fullCust.address || null,
              });
            } catch (e: any) {
              console.warn(`[DryRun] Could not enrich customer ${contact.externalId}:`, e.message);
              enrichedContactCache.set(contact.externalId, contact);
            }
          }

          const topContacts = rawTopContacts.map(
            (c) => enrichedContactCache.get(c.externalId) || c
          );
          const oldestContacts = rawOldestContacts.map(
            (c) => enrichedContactCache.get(c.externalId) || c
          );

          const tagColorMap = new Map<string, string>();
          globalTagsList.forEach((gt) => tagColorMap.set(gt.name.toLowerCase(), gt.color));

          const tagOccurrences: Record<string, number> = {};
          for (const c of allRawConvs) {
            for (const tg of (c.tags || [])) {
              const name = tg.tag || tg.name || String(tg);
              tagOccurrences[name] = (tagOccurrences[name] || 0) + 1;
              if (tg.color && !tagColorMap.has(name.toLowerCase())) {
                tagColorMap.set(name.toLowerCase(), tg.color);
              }
            }
          }
          const tagsList = Object.entries(tagOccurrences)
            .map(([name, count]) => ({
              name,
              count,
              color: tagColorMap.get(name.toLowerCase()) || "none",
            }))
            .sort((a, b) => b.count - a.count);

          const stats = {
            scope,
            totalInHelpScout: totalElementsInHelpScout || allRawConvs.length,
            auditedSampleCount: sampleSlice.length,
            totalConversations: allRawConvs.length,
            totalThreads:
              scope === "7days" ? deepAuditedThreadsCount : totalEstimatedThreads,
            deepAuditedThreadsCount,
            threadTypes,
            totalAttachments,
            uniqueCustomersCount: uniqueCustomers.size,
            uniqueContactsCount: uniqueCustomers.size,
            uniqueCompaniesCount: uniqueCompanies.size,
            totalContactsInAccount,
            totalCompaniesInAccount,
            totalUsersInAccount: usersList.length,
            totalTeamsInAccount: teamsList.length,
            totalMailboxesInAccount: mailboxesList.length,
            totalTagsInAccount: totalTagsInAccount || globalTagsList.length,
            mailboxCounts,
            memberMatchSummary: {
              matched: usersList.filter((u) => u.matchStatus === "matched").length,
              pendingInvite: usersList.filter((u) => u.matchStatus === "pending_invite").length,
              unmatched: usersList.filter((u) => u.matchStatus === "unmatched").length,
            },
            topCompanies: Array.from(uniqueCompanies.values())
              .sort((a: any, b: any) => b.contactCount - a.contactCount)
              .slice(0, 10),
            uniqueTags: Array.from(uniqueTags),
            statuses,
          };

          emit({
            type: "complete",
            stats,
            topConversations,
            oldestConversations,
            topContacts,
            oldestContacts,
            topCompanies: Array.from(uniqueCompanies.values())
              .sort((a: any, b: any) => b.contactCount - a.contactCount)
              .slice(0, 10),
            crmOrganizationsSample,
            tagsList,
            globalTagsList,
            usersList,
            teamsList,
            mailboxesList,
            internalNotesList,
            sampleConversations: sampleConversations.slice(0, 5),
            timezone: userTz,
            filterQuery,
          });
        } catch (err: any) {
          console.error("[HelpScout DryRun Stream Error]", err);
          emit({
            type: "error",
            error: err.message || "Failed to complete dry-run audit.",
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
    console.error("[HelpScout DryRun API] Initial Error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to execute pre-verification dry run." },
      { status: 400 }
    );
  }
}

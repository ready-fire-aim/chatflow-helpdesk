import { NextRequest, NextResponse } from "next/server";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { getTenantDb, ciLike } from "@/db";
import {
  conversations,
  conversationTags,
  customers,
  kbArticles,
  mailboxes,
  tags,
  users,
} from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { getUserPermittedMailboxIds } from "@/lib/permissions";
import { parseSearchQuery } from "@/lib/search/query-parser";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseDateBoundary(
  dateStr: string,
  endOfDay = false
): Date | null {
  const cleaned = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
    const parsed = new Date(cleaned);
    return isNaN(parsed.getTime()) ? null : parsed;
  }
  const suffix = endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z";
  const d = new Date(`${cleaned}${suffix}`);
  return isNaN(d.getTime()) ? null : d;
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession();
    if (!session?.userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const orgId =
      session.organizationId || "11111111-1111-4111-8111-111111111111";
    const db = getTenantDb(orgId);

    const sp = request.nextUrl.searchParams;
    const rawQuery = (sp.get("q") || "").trim();
    const sort = sp.get("sort") || "newest"; // newest | oldest | waiting
    const page = Math.max(1, Number(sp.get("page") || 1));
    const limit = Math.min(50, Math.max(1, Number(sp.get("limit") || 25)));
    const offset = (page - 1) * limit;

    if (!rawQuery) {
      return NextResponse.json({
        conversations: [],
        customers: [],
        articles: [],
        total: 0,
        page,
        totalPages: 1,
        query: rawQuery,
      });
    }

    // Enforce mailbox-level RBAC permissions
    const permittedMailboxIds = await getUserPermittedMailboxIds(
      session.userId,
      orgId
    );
    if (permittedMailboxIds !== null && permittedMailboxIds.length === 0) {
      return NextResponse.json({
        conversations: [],
        customers: [],
        articles: [],
        total: 0,
        page,
        totalPages: 1,
        query: rawQuery,
      });
    }

    const parsed = parseSearchQuery(rawQuery);
    const conditions: SQL[] = [
      eq(conversations.organizationId, orgId),
      sql`${conversations.state} != 'deleted'`,
    ];

    if (permittedMailboxIds !== null) {
      conditions.push(inArray(conversations.mailboxId, permittedMailboxIds));
    }

    // 1. Apply structured operators (AND across operators, OR within comma-separated values)
    for (const op of parsed.operators) {
      const orConds: SQL[] = [];

      switch (op.key) {
        case "assigned": {
          for (const val of op.values) {
            const lower = val.toLowerCase();
            if (lower === "unassigned" || lower === "none") {
              orConds.push(isNull(conversations.assignedUserId));
            } else if (lower === "me" || lower === "mine") {
              orConds.push(eq(conversations.assignedUserId, session.userId));
            } else {
              const pat = `%${val}%`;
              orConds.push(
                or(ciLike(users.name, pat), ciLike(users.email, pat))!
              );
            }
          }
          break;
        }
        case "contact": {
          for (const val of op.values) {
            const pat = `%${val}%`;
            orConds.push(
              or(
                ciLike(customers.fullName, pat),
                ciLike(customers.primaryEmail, pat),
                ciLike(conversations.customerEmail, pat)
              )!
            );
          }
          break;
        }
        case "company": {
          for (const val of op.values) {
            orConds.push(ciLike(customers.companyName, `%${val}%`));
          }
          break;
        }
        case "inbox": {
          for (const val of op.values) {
            const pat = `%${val}%`;
            orConds.push(
              or(ciLike(mailboxes.name, pat), ciLike(mailboxes.email, pat))!
            );
          }
          break;
        }
        case "status": {
          for (const val of op.values) {
            const norm = val.toLowerCase();
            const mapped = norm === "active" ? "open" : norm;
            orConds.push(eq(conversations.status, mapped));
          }
          break;
        }
        case "subject": {
          for (const val of op.values) {
            orConds.push(ciLike(conversations.subject, `%${val}%`));
          }
          break;
        }
        case "tag": {
          for (const val of op.values) {
            const pat = `%${val}%`;
            orConds.push(
              sql`EXISTS (
                SELECT 1 FROM conversation_tags ct
                INNER JOIN tags t ON ct.tag_id = t.id
                WHERE ct.conversation_id = ${conversations.id}
                  AND LOWER(t.name) LIKE LOWER(${pat})
              )`
            );
          }
          break;
        }
        case "type": {
          for (const val of op.values) {
            const norm = val.toLowerCase();
            if (norm === "note" || norm === "notes") {
              orConds.push(
                sql`EXISTS (
                  SELECT 1 FROM messages m
                  WHERE m.conversation_id = ${conversations.id}
                    AND m.type = 'internal_note'
                )`
              );
            } else if (norm === "email" || norm === "reply" || norm === "replies") {
              orConds.push(
                sql`EXISTS (
                  SELECT 1 FROM messages m
                  WHERE m.conversation_id = ${conversations.id}
                    AND m.type IN ('customer_reply', 'agent_reply')
                )`
              );
            }
          }
          break;
        }
        case "priority": {
          for (const val of op.values) {
            const norm = val.toLowerCase();
            if (["low", "normal", "high", "urgent"].includes(norm)) {
              orConds.push(eq(conversations.priority, norm));
            }
          }
          break;
        }
        case "body": {
          for (const val of op.values) {
            const pat = `%${val}%`;
            orConds.push(
              sql`EXISTS (
                SELECT 1 FROM messages m
                WHERE m.conversation_id = ${conversations.id}
                  AND (LOWER(m.body_text) LIKE LOWER(${pat}) OR (m.body_text IS NULL AND LOWER(m.body_html) LIKE LOWER(${pat})))
              )`
            );
          }
          break;
        }
        case "replyfrom": {
          for (const val of op.values) {
            const pat = `%${val}%`;
            orConds.push(
              sql`EXISTS (
                SELECT 1 FROM messages m
                LEFT JOIN users u ON m.sender_user_id = u.id
                WHERE m.conversation_id = ${conversations.id}
                  AND m.type = 'agent_reply'
                  AND (LOWER(u.name) LIKE LOWER(${pat}) OR LOWER(u.email) LIKE LOWER(${pat}) OR LOWER(m.from_email) LIKE LOWER(${pat}) OR LOWER(m.from_name) LIKE LOWER(${pat}))
              )`
            );
          }
          break;
        }
        case "notefrom": {
          for (const val of op.values) {
            const pat = `%${val}%`;
            orConds.push(
              sql`EXISTS (
                SELECT 1 FROM messages m
                LEFT JOIN users u ON m.sender_user_id = u.id
                WHERE m.conversation_id = ${conversations.id}
                  AND m.type = 'internal_note'
                  AND (LOWER(u.name) LIKE LOWER(${pat}) OR LOWER(u.email) LIKE LOWER(${pat}))
              )`
            );
          }
          break;
        }
        case "number": {
          for (const val of op.values) {
            const num = Number(val.replace(/^#/, ""));
            if (!isNaN(num) && num > 0) {
              orConds.push(eq(conversations.number, num));
            }
          }
          break;
        }
        case "id": {
          for (const val of op.values) {
            if (UUID_REGEX.test(val)) {
              orConds.push(eq(conversations.id, val));
            }
          }
          break;
        }
        case "email": {
          for (const val of op.values) {
            const pat = `%${val}%`;
            orConds.push(
              or(
                ciLike(conversations.customerEmail, pat),
                ciLike(customers.primaryEmail, pat),
                sql`EXISTS (
                  SELECT 1 FROM messages m
                  WHERE m.conversation_id = ${conversations.id}
                    AND (
                      LOWER(m.from_email) LIKE LOWER(${pat})
                      OR LOWER(CAST(m.to_emails AS TEXT)) LIKE LOWER(${pat})
                      OR LOWER(CAST(m.cc_emails AS TEXT)) LIKE LOWER(${pat})
                      OR LOWER(CAST(m.bcc_emails AS TEXT)) LIKE LOWER(${pat})
                    )
                )`
              )!
            );
          }
          break;
        }
        case "attachments": {
          for (const val of op.values) {
            const norm = val.toLowerCase();
            if (norm === "true" || norm === "yes" || norm === "1") {
              orConds.push(eq(conversations.hasAttachments, true));
            } else if (norm === "false" || norm === "no" || norm === "0") {
              orConds.push(eq(conversations.hasAttachments, false));
            } else {
              const pat = `%${val}%`;
              orConds.push(
                sql`EXISTS (
                  SELECT 1 FROM attachments a
                  WHERE a.conversation_id = ${conversations.id}
                    AND LOWER(a.file_name) LIKE LOWER(${pat})
                )`
              );
            }
          }
          break;
        }
        case "after": {
          const d = parseDateBoundary(op.values[0], false);
          if (d) orConds.push(gte(conversations.createdAt, d));
          break;
        }
        case "before": {
          const d = parseDateBoundary(op.values[0], true);
          if (d) orConds.push(lte(conversations.createdAt, d));
          break;
        }
        case "on": {
          for (const val of op.values) {
            const start = parseDateBoundary(val, false);
            const end = parseDateBoundary(val, true);
            if (start && end) {
              orConds.push(
                and(
                  gte(conversations.createdAt, start),
                  lte(conversations.createdAt, end)
                )!
              );
            }
          }
          break;
        }
        case "between": {
          let startStr = "";
          let endStr = "";
          if (op.values.length >= 2) {
            startStr = op.values[0];
            endStr = op.values[1];
          } else if (op.values[0]?.includes("..")) {
            [startStr, endStr] = op.values[0].split("..");
          } else if (op.values[0]?.includes("to")) {
            [startStr, endStr] = op.values[0].split("to");
          }
          const start = startStr ? parseDateBoundary(startStr, false) : null;
          const end = endStr ? parseDateBoundary(endStr, true) : null;
          if (start && end) {
            orConds.push(
              and(
                gte(conversations.createdAt, start),
                lte(conversations.createdAt, end)
              )!
            );
          }
          break;
        }
      }

      if (orConds.length === 1) {
        conditions.push(orConds[0]);
      } else if (orConds.length > 1) {
        conditions.push(or(...orConds)!);
      }
    }

    // 2. Apply free-text terms across subject, preview, #number, customer, and full message body
    for (const term of parsed.textTerms) {
      const pat = `%${term}%`;
      const numericPart = Number(term.replace(/^#/, ""));
      const termOrs: SQL[] = [
        ciLike(conversations.subject, pat),
        ciLike(conversations.preview, pat),
        ciLike(conversations.customerEmail, pat),
        ciLike(customers.fullName, pat),
        ciLike(customers.companyName, pat),
        sql`EXISTS (
          SELECT 1 FROM messages m
          WHERE m.conversation_id = ${conversations.id}
            AND (
              LOWER(m.body_text) LIKE LOWER(${pat})
              OR (m.body_text IS NULL AND LOWER(m.body_html) LIKE LOWER(${pat}))
              OR LOWER(m.from_email) LIKE LOWER(${pat})
              OR LOWER(m.from_name) LIKE LOWER(${pat})
            )
        )`,
      ];
      if (!isNaN(numericPart) && numericPart > 0 && /^#?\d+$/.test(term)) {
        termOrs.push(eq(conversations.number, numericPart));
      }
      conditions.push(or(...termOrs)!);
    }

    const whereClause = and(...conditions);

    const orderByClause =
      sort === "oldest"
        ? asc(conversations.lastReplyAt)
        : sort === "waiting"
        ? asc(conversations.customerWaitingSince)
        : desc(conversations.lastReplyAt);

    // 3. Execute total count + paginated conversation rows + secondary customer/KB matches in parallel
    const freeTextJoined = parsed.textTerms.join(" ").trim();

    const [countResult, convRows, customerRows, kbRows] = await Promise.all([
      db
        .select({ count: sql<number>`COUNT(*)` })
        .from(conversations)
        .leftJoin(customers, eq(conversations.customerId, customers.id))
        .leftJoin(mailboxes, eq(conversations.mailboxId, mailboxes.id))
        .leftJoin(users, eq(conversations.assignedUserId, users.id))
        .where(whereClause),

      db
        .select({
          id: conversations.id,
          number: conversations.number,
          mailboxId: conversations.mailboxId,
          mailboxName: mailboxes.name,
          mailboxEmail: mailboxes.email,
          customerId: conversations.customerId,
          customerEmail: conversations.customerEmail,
          customerName: customers.fullName,
          customerCompany: customers.companyName,
          assignedUserId: conversations.assignedUserId,
          assignedUserName: users.name,
          status: conversations.status,
          priority: conversations.priority,
          subject: conversations.subject,
          preview: conversations.preview,
          hasAttachments: conversations.hasAttachments,
          isStarred: conversations.isStarred,
          isReadByAgent: conversations.isReadByAgent,
          threadsCount: conversations.threadsCount,
          lastReplyAt: conversations.lastReplyAt,
          createdAt: conversations.createdAt,
        })
        .from(conversations)
        .leftJoin(customers, eq(conversations.customerId, customers.id))
        .leftJoin(mailboxes, eq(conversations.mailboxId, mailboxes.id))
        .leftJoin(users, eq(conversations.assignedUserId, users.id))
        .where(whereClause)
        .orderBy(orderByClause, desc(conversations.createdAt))
        .limit(limit)
        .offset(offset),

      freeTextJoined
        ? db
            .select({
              id: customers.id,
              fullName: customers.fullName,
              primaryEmail: customers.primaryEmail,
              companyName: customers.companyName,
              totalConversationsCount: customers.totalConversationsCount,
            })
            .from(customers)
            .where(
              and(
                eq(customers.organizationId, orgId),
                or(
                  ciLike(customers.fullName, `%${freeTextJoined}%`),
                  ciLike(customers.primaryEmail, `%${freeTextJoined}%`),
                  ciLike(customers.companyName, `%${freeTextJoined}%`)
                )
              )
            )
            .limit(12)
        : Promise.resolve([]),

      freeTextJoined
        ? db
            .select({
              id: kbArticles.id,
              title: kbArticles.title,
              slug: kbArticles.slug,
              excerpt: kbArticles.excerpt,
              status: kbArticles.status,
              visibility: kbArticles.visibility,
              updatedAt: kbArticles.updatedAt,
            })
            .from(kbArticles)
            .where(
              and(
                eq(kbArticles.organizationId, orgId),
                or(
                  ciLike(kbArticles.title, `%${freeTextJoined}%`),
                  ciLike(kbArticles.excerpt, `%${freeTextJoined}%`),
                  ciLike(kbArticles.contentHtml, `%${freeTextJoined}%`)
                )
              )
            )
            .limit(12)
        : Promise.resolve([]),
    ]);

    // 4. Attach tags to returned conversations
    const convIds = convRows.map((c) => c.id);
    const tagsByConv = new Map<
      string,
      Array<{ id: string; name: string; color: string | null }>
    >();

    if (convIds.length > 0) {
      const tagLinks = await db
        .select({
          conversationId: conversationTags.conversationId,
          tagId: tags.id,
          tagName: tags.name,
          tagColor: tags.color,
        })
        .from(conversationTags)
        .innerJoin(tags, eq(conversationTags.tagId, tags.id))
        .where(inArray(conversationTags.conversationId, convIds));

      for (const tl of tagLinks) {
        if (!tagsByConv.has(tl.conversationId)) {
          tagsByConv.set(tl.conversationId, []);
        }
        tagsByConv.get(tl.conversationId)!.push({
          id: tl.tagId,
          name: tl.tagName,
          color: tl.tagColor,
        });
      }
    }

    const total = Number(countResult[0]?.count || 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    return NextResponse.json({
      query: rawQuery,
      parsed,
      conversations: convRows.map((c) => ({
        ...c,
        customerName:
          c.customerName ||
          c.customerEmail?.split("@")[0] ||
          "Unknown Customer",
        tags: tagsByConv.get(c.id) || [],
      })),
      customers: customerRows,
      articles: kbRows,
      total,
      page,
      totalPages,
    });
  } catch (error) {
    console.error("[Search API] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to execute search.",
      },
      { status: 500 }
    );
  }
}

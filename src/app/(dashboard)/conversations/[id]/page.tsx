import Link from "next/link";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getTenantDb } from "@/db";
import { conversations } from "@/db/schema";
import { getServerSession } from "@/lib/auth-session";
import { getUserPermittedMailboxIds } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ConversationRedirectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const rawId = decodeURIComponent(id || "").trim();

  const session = await getServerSession();
  if (!session?.userId) {
    redirect(`/login?callbackUrl=${encodeURIComponent(`/conversations/${rawId}`)}`);
  }

  const orgId =
    session.organizationId || "11111111-1111-4111-8111-111111111111";
  const db = getTenantDb(orgId);

  const normalizedNumber = rawId.startsWith("#") ? rawId.slice(1).trim() : rawId;
  const isUuid = UUID_RE.test(rawId);
  const isNumeric = /^\d+$/.test(normalizedNumber);

  let conv: {
    id: string;
    mailboxId: string;
    status: string;
    state: string;
    assignedUserId: string | null;
  } | null = null;

  if (isUuid) {
    const [row] = await db
      .select({
        id: conversations.id,
        mailboxId: conversations.mailboxId,
        status: conversations.status,
        state: conversations.state,
        assignedUserId: conversations.assignedUserId,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, orgId),
          eq(conversations.id, rawId)
        )
      )
      .limit(1);
    conv = row || null;
  } else if (isNumeric) {
    const ticketNum = Number(normalizedNumber);
    if (Number.isSafeInteger(ticketNum) && ticketNum > 0) {
      const [row] = await db
        .select({
          id: conversations.id,
          mailboxId: conversations.mailboxId,
          status: conversations.status,
          state: conversations.state,
          assignedUserId: conversations.assignedUserId,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            eq(conversations.number, ticketNum)
          )
        )
        .limit(1);
      conv = row || null;
    }
  }

  if (conv) {
    const permittedMailboxIds = await getUserPermittedMailboxIds(
      session.userId,
      orgId
    );
    const hasAccess =
      permittedMailboxIds === null ||
      permittedMailboxIds.includes(conv.mailboxId);

    if (hasAccess) {
      const targetFolder =
        conv.state === "deleted"
          ? "deleted"
          : conv.status === "spam"
            ? "spam"
            : conv.status === "closed"
              ? "closed"
              : conv.status === "pending"
                ? "pending"
                : conv.assignedUserId === session.userId
                  ? "mine"
                  : conv.assignedUserId
                    ? "assigned"
                    : "unassigned";

      redirect(
        `/inbox?folder=${targetFolder}&conversationId=${encodeURIComponent(conv.id)}`
      );
    }
  }

  return (
    <div className="flex min-h-[70vh] items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-xs space-y-3">
        <h1 className="text-base font-bold text-slate-900">
          Conversation not found
        </h1>
        <p className="text-xs text-slate-500">
          Ticket <code className="font-mono">{rawId}</code> could not be found
          or you don&apos;t have permission to access its mailbox.
        </p>
        <div className="pt-2">
          <Link
            href="/inbox"
            className="inline-flex items-center justify-center rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            Back to Inbox
          </Link>
        </div>
      </div>
    </div>
  );
}

"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  BookOpen,
  Building2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Inbox,
  Loader2,
  Paperclip,
  Search,
  Star,
  User,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/components/providers/workspace-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  TimeframeCalendar,
  type TimeframeOperator,
} from "@/components/search/timeframe-calendar";

interface SearchConversationResult {
  id: string;
  number: number;
  mailboxId: string;
  mailboxName: string | null;
  mailboxEmail: string | null;
  customerId: string | null;
  customerEmail: string | null;
  customerName: string;
  customerCompany: string | null;
  assignedUserId: string | null;
  assignedUserName: string | null;
  status: string;
  priority: string;
  subject: string;
  preview: string | null;
  hasAttachments: boolean;
  isStarred: boolean;
  isReadByAgent: boolean;
  threadsCount: number;
  lastReplyAt: string | null;
  createdAt: string;
  tags: Array<{ id: string; name: string; color: string | null }>;
}

interface SearchCustomerResult {
  id: string;
  fullName: string;
  primaryEmail: string;
  companyName: string | null;
  totalConversationsCount: number;
}

interface SearchArticleResult {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  status: string;
  visibility: string;
  updatedAt: string;
}

const BASIC_FILTERS_PRIMARY = [
  { key: "assigned:", hint: "Agent name, email, or unassigned" },
  { key: "contact:", hint: "Customer name or email" },
  { key: "company:", hint: "Company name" },
  { key: "inbox:", hint: "Mailbox name or email" },
  { key: "status:", hint: "open, pending, closed, spam" },
  { key: "subject:", hint: "Words in subject line" },
  { key: "tag:", hint: "Tag name (comma for OR, space for AND)" },
];

const BASIC_FILTERS_EXTRA = [
  { key: "type:", hint: "email or note" },
  { key: "body:", hint: "Full-text words inside email/note body" },
  { key: "replyFrom:", hint: "Agent who replied" },
  { key: "noteFrom:", hint: "Agent who wrote internal note" },
  { key: "number:", hint: "Ticket number (e.g. 1873)" },
  { key: "id:", hint: "Conversation UUID" },
  { key: "email:", hint: "Participant email (From/To/CC/BCC)" },
  { key: "attachments:", hint: "true, false, or filename" },
];

const TIMEFRAME_FILTERS = [
  { key: "after:", hint: "YYYY-MM-DD" },
  { key: "before:", hint: "YYYY-MM-DD" },
  { key: "between:", hint: "YYYY-MM-DD..YYYY-MM-DD" },
  { key: "on:", hint: "YYYY-MM-DD" },
];

function formatRelativeDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export default function GlobalSearchPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { selectedTenant } = useWorkspace();

  const initialQ = searchParams.get("q") || "";
  const [query, setQuery] = React.useState(initialQ);
  const [showMoreFilters, setShowMoreFilters] = React.useState(false);
  const [showAllRecent, setShowAllRecent] = React.useState(false);
  const [recentSearches, setRecentSearches] = React.useState<string[]>([]);
  const [activeCalendarOp, setActiveCalendarOp] =
    React.useState<TimeframeOperator | null>(null);

  const [activeTab, setActiveTab] = React.useState<"conversations" | "customers" | "articles">("conversations");
  const [sort, setSort] = React.useState<"newest" | "oldest" | "waiting">("newest");
  const [page, setPage] = React.useState(1);

  const [isLoading, setIsLoading] = React.useState(false);
  const [conversations, setConversations] = React.useState<SearchConversationResult[]>([]);
  const [customers, setCustomers] = React.useState<SearchCustomerResult[]>([]);
  const [articles, setArticles] = React.useState<SearchArticleResult[]>([]);
  const [total, setTotal] = React.useState(0);
  const [totalPages, setTotalPages] = React.useState(1);

  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const recentStorageKey = `hs_recent_searches_${selectedTenant?.id || "default"}`;

  // Load recent searches from localStorage
  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(recentStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setRecentSearches(parsed);
      }
    } catch {}
  }, [recentStorageKey]);

  const saveRecentSearch = React.useCallback(
    (term: string) => {
      const cleaned = term.trim();
      if (!cleaned || cleaned.length < 2) return;
      setRecentSearches((prev) => {
        const next = [cleaned, ...prev.filter((t) => t !== cleaned)].slice(0, 12);
        try {
          window.localStorage.setItem(recentStorageKey, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [recentStorageKey]
  );

  // Sync URL query param on mount / change
  React.useEffect(() => {
    const urlQ = searchParams.get("q") || "";
    if (urlQ && urlQ !== query) {
      setQuery(urlQ);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Autofocus search input on mount & handle Esc key to close
  React.useEffect(() => {
    inputRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        router.push("/inbox");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router]);

  // Execute live debounced search
  React.useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setConversations([]);
      setCustomers([]);
      setArticles([]);
      setTotal(0);
      setTotalPages(1);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setIsLoading(true);
      const params = new URLSearchParams();
      params.set("q", trimmed);
      params.set("sort", sort);
      params.set("page", String(page));
      params.set("limit", "25");

      fetch(`/api/search?${params.toString()}`, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!data) return;
          setConversations(data.conversations || []);
          setCustomers(data.customers || []);
          setArticles(data.articles || []);
          setTotal(Number(data.total || 0));
          setTotalPages(Math.max(1, Number(data.totalPages || 1)));
          saveRecentSearch(trimmed);
        })
        .catch((err) => {
          if (err?.name !== "AbortError") {
            console.error("[Search] Fetch error:", err);
          }
        })
        .finally(() => {
          setIsLoading(false);
        });
    }, 240);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, sort, page, saveRecentSearch]);

  const handleInsertFilter = (filterKey: string) => {
    const isTimeframe =
      filterKey === "after:" ||
      filterKey === "before:" ||
      filterKey === "between:" ||
      filterKey === "on:";

    setQuery((prev) => {
      const cleanedPrev = prev
        .replace(/\s*(after|before|between|on):$/i, "")
        .trimEnd();
      return cleanedPrev ? `${cleanedPrev} ${filterKey}` : filterKey;
    });
    setPage(1);

    if (isTimeframe) {
      setActiveCalendarOp(filterKey as TimeframeOperator);
    } else {
      setActiveCalendarOp(null);
    }

    setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
  };

  const handleCalendarDateSelected = (formattedValue: string) => {
    const op = activeCalendarOp;
    setActiveCalendarOp(null);
    if (!op) return;

    setQuery((prev) => {
      const idx = prev.lastIndexOf(op);
      if (idx !== -1 && idx + op.length === prev.length) {
        return `${prev}${formattedValue} `;
      }
      const base = prev.trimEnd();
      return base ? `${base} ${op}${formattedValue} ` : `${op}${formattedValue} `;
    });
    setPage(1);
    setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim()) {
      saveRecentSearch(query.trim());
      setPage(1);
    }
  };

  const statusBadgeStyle = (status: string) => {
    if (status === "open") return "bg-emerald-50 text-emerald-700 border-emerald-200";
    if (status === "pending") return "bg-amber-50 text-amber-700 border-amber-200";
    if (status === "closed") return "bg-slate-100 text-slate-600 border-slate-200";
    if (status === "spam") return "bg-red-50 text-red-700 border-red-200";
    return "bg-slate-100 text-slate-600 border-slate-200";
  };

  const visibleRecent = showAllRecent ? recentSearches : recentSearches.slice(0, 5);

  return (
    <div className="flex h-full w-full flex-col bg-white overflow-hidden">
      {/* Top Search Header (Help Scout style) */}
      <div className="border-b border-slate-200 bg-white px-6 pt-4 pb-4">
        <div className="mx-auto max-w-6xl space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Search className="h-4 w-4 text-blue-600" />
              <span>Search</span>
            </div>
            <button
              type="button"
              onClick={() => router.push("/inbox")}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              title="Close Search (Esc)"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => {
                const val = e.target.value;
                setQuery(val);
                setPage(1);
                const match = val.match(/(?:^|\s)(after:|before:|between:|on:)$/i);
                if (match) {
                  setActiveCalendarOp(match[1].toLowerCase() as TimeframeOperator);
                } else if (activeCalendarOp) {
                  setActiveCalendarOp(null);
                }
              }}
              placeholder="Search conversations, email bodies, customers, tags, or use filters (e.g. tag:vip status:open)..."
              className="h-11 w-full rounded-lg border-2 border-blue-500/80 bg-white pl-10 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none shadow-2xs"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setActiveCalendarOp(null);
                  setPage(1);
                  inputRef.current?.focus();
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
                title="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}

            {activeCalendarOp && (
              <TimeframeCalendar
                operator={activeCalendarOp}
                onSelectDate={handleCalendarDateSelected}
                onClose={() => setActiveCalendarOp(null)}
              />
            )}
          </form>
        </div>
      </div>

      {/* Main 2-Column Body */}
      <div className="flex-1 overflow-y-auto bg-slate-50/40">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-6 md:flex-row">
          {/* Left Sidebar: Recent + Filters */}
          <aside className="w-full shrink-0 space-y-6 md:w-52">
            {/* Recent Searches */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-800">Recent</h3>
                {recentSearches.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setRecentSearches([]);
                      try {
                        window.localStorage.removeItem(recentStorageKey);
                      } catch {}
                    }}
                    className="text-[11px] text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    clear
                  </button>
                )}
              </div>
              {recentSearches.length === 0 ? (
                <p className="text-[11px] text-slate-400">No recent searches</p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {visibleRecent.map((item) => (
                    <li key={item}>
                      <button
                        type="button"
                        onClick={() => {
                          setQuery(item);
                          setPage(1);
                          inputRef.current?.focus();
                        }}
                        className="w-full truncate text-left font-medium text-blue-600 hover:underline cursor-pointer"
                        title={item}
                      >
                        {item}
                      </button>
                    </li>
                  ))}
                  {recentSearches.length > 5 && (
                    <li>
                      <button
                        type="button"
                        onClick={() => setShowAllRecent((p) => !p)}
                        className="text-[11px] text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {showAllRecent ? "less..." : "more..."}
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </div>

            {/* Filters */}
            <div className="space-y-4">
              <h3 className="text-xs font-bold text-slate-800">Filters</h3>

              {/* BASICS */}
              <div>
                <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Basics
                </div>
                <ul className="space-y-1 text-xs">
                  {BASIC_FILTERS_PRIMARY.map((f) => (
                    <li key={f.key}>
                      <button
                        type="button"
                        onClick={() => handleInsertFilter(f.key)}
                        title={f.hint}
                        className="font-medium text-blue-600 hover:underline cursor-pointer"
                      >
                        {f.key}
                      </button>
                    </li>
                  ))}
                  {showMoreFilters &&
                    BASIC_FILTERS_EXTRA.map((f) => (
                      <li key={f.key}>
                        <button
                          type="button"
                          onClick={() => handleInsertFilter(f.key)}
                          title={f.hint}
                          className="font-medium text-blue-600 hover:underline cursor-pointer"
                        >
                          {f.key}
                        </button>
                      </li>
                    ))}
                  <li>
                    <button
                      type="button"
                      onClick={() => setShowMoreFilters((p) => !p)}
                      className="mt-0.5 text-[11px] text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showMoreFilters ? "less filters ..." : "more filters ..."}
                    </button>
                  </li>
                </ul>
              </div>

              {/* TIMEFRAME */}
              <div>
                <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Timeframe
                </div>
                <ul className="space-y-1 text-xs">
                  {TIMEFRAME_FILTERS.map((f) => (
                    <li key={f.key}>
                      <button
                        type="button"
                        onClick={() => handleInsertFilter(f.key)}
                        title={`Format: ${f.hint}`}
                        className="font-medium text-blue-600 hover:underline cursor-pointer"
                      >
                        {f.key}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </aside>

          {/* Right Main Area: Tips or Live Results */}
          <main className="min-w-0 flex-1">
            {!query.trim() ? (
              <div className="rounded-xl border border-slate-200 bg-white p-8 shadow-2xs">
                <div className="max-w-lg space-y-5">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                      <Search className="h-5 w-5" />
                    </div>
                    <h2 className="text-base font-bold text-slate-900">
                      Did you know?
                    </h2>
                  </div>

                  <div className="space-y-3 text-xs text-slate-600">
                    <div>
                      <p>
                        To find results that match <strong>ALL</strong> conditions, separate multiple filters with a space:
                      </p>
                      <code className="mt-1 inline-block rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-800">
                        tag:abc tag:123
                      </code>
                    </div>

                    <div>
                      <p>
                        To find results that match <strong>ANY</strong> condition, use a comma:
                      </p>
                      <code className="mt-1 inline-block rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-800">
                        tag:abc,123
                      </code>
                    </div>

                    <div>
                      <p>
                        Search inside email bodies, customer companies, or filter by date:
                      </p>
                      <code className="mt-1 inline-block rounded bg-slate-100 px-2 py-1 text-[11px] text-slate-800">
                        body:&quot;invoice&quot; status:open after:2026-10-01
                      </code>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Tabs & Sort Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-2xs">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setActiveTab("conversations")}
                      className={cn(
                        "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer",
                        activeTab === "conversations"
                          ? "bg-blue-50 text-blue-700"
                          : "text-slate-600 hover:bg-slate-100"
                      )}
                    >
                      <Inbox className="h-3.5 w-3.5" />
                      <span>Conversations</span>
                      <Badge variant="secondary" className="text-[10px]">
                        {total}
                      </Badge>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab("customers")}
                      className={cn(
                        "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer",
                        activeTab === "customers"
                          ? "bg-blue-50 text-blue-700"
                          : "text-slate-600 hover:bg-slate-100"
                      )}
                    >
                      <Users className="h-3.5 w-3.5" />
                      <span>Customers</span>
                      <Badge variant="secondary" className="text-[10px]">
                        {customers.length}
                      </Badge>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab("articles")}
                      className={cn(
                        "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer",
                        activeTab === "articles"
                          ? "bg-blue-50 text-blue-700"
                          : "text-slate-600 hover:bg-slate-100"
                      )}
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>Knowledge Base</span>
                      <Badge variant="secondary" className="text-[10px]">
                        {articles.length}
                      </Badge>
                    </button>
                  </div>

                  {activeTab === "conversations" && (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-slate-400">Sort:</span>
                      <select
                        value={sort}
                        onChange={(e) => {
                          setSort(e.target.value as "newest" | "oldest" | "waiting");
                          setPage(1);
                        }}
                        className="h-7 rounded border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="newest">Newest Reply</option>
                        <option value="oldest">Oldest Reply</option>
                        <option value="waiting">Waiting Longest</option>
                      </select>
                    </div>
                  )}
                </div>

                {/* Loading State */}
                {isLoading && (
                  <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-12 text-xs text-slate-500">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin text-blue-600" />
                    Searching across workspace...
                  </div>
                )}

                {/* TAB 1: CONVERSATIONS */}
                {!isLoading && activeTab === "conversations" && (
                  <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
                    {conversations.length === 0 ? (
                      <div className="p-10 text-center">
                        <p className="text-sm font-semibold text-slate-700">
                          No matching conversations found
                        </p>
                        <p className="mt-1 text-xs text-slate-400">
                          Try adjusting your keywords or removing a filter operator.
                        </p>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {conversations.map((conv) => (
                          <Link
                            key={conv.id}
                            href={`/inbox?conversationId=${conv.id}`}
                            className="flex items-start justify-between gap-4 px-5 py-3.5 hover:bg-blue-50/40 transition-colors"
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-slate-900">
                                  {conv.customerName}
                                </span>
                                {conv.customerEmail && (
                                  <span className="text-[11px] text-slate-400">
                                    &lt;{conv.customerEmail}&gt;
                                  </span>
                                )}
                                {conv.customerCompany && (
                                  <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                                    <Building2 className="h-2.5 w-2.5" />
                                    {conv.customerCompany}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-2">
                                {conv.isStarred && (
                                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400 shrink-0" />
                                )}
                                <span className="text-sm font-semibold text-slate-900 truncate">
                                  {conv.subject || "(No subject)"}
                                </span>
                                <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                  #{conv.number}
                                </span>
                              </div>

                              {conv.preview && (
                                <p className="text-xs text-slate-500 line-clamp-2">
                                  {conv.preview}
                                </p>
                              )}

                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <span
                                  className={cn(
                                    "rounded-full border px-2 py-0.5 text-[10px] font-semibold capitalize",
                                    statusBadgeStyle(conv.status)
                                  )}
                                >
                                  {conv.status === "open" ? "Active" : conv.status}
                                </span>

                                {conv.mailboxName && (
                                  <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                                    {conv.mailboxName}
                                  </span>
                                )}

                                {conv.assignedUserName && (
                                  <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700">
                                    <User className="h-2.5 w-2.5" />
                                    {conv.assignedUserName}
                                  </span>
                                )}

                                {conv.tags.map((t) => (
                                  <span
                                    key={t.id}
                                    className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-purple-50 text-purple-700 border border-purple-200"
                                  >
                                    {t.name}
                                  </span>
                                ))}

                                {conv.hasAttachments && (
                                  <Paperclip className="h-3 w-3 text-slate-400" />
                                )}
                              </div>
                            </div>

                            <div className="shrink-0 text-right space-y-1">
                              <div className="flex items-center justify-end gap-1 text-[11px] text-slate-400">
                                <Clock className="h-3 w-3" />
                                <span>
                                  {formatRelativeDate(conv.lastReplyAt || conv.createdAt)}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {conv.threadsCount} message{conv.threadsCount === 1 ? "" : "s"}
                              </div>
                            </div>
                          </Link>
                        ))}
                      </div>
                    )}

                    {/* Pagination */}
                    {totalPages > 1 && (
                      <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs">
                        <span className="text-slate-500">
                          Page {page} of {totalPages} ({total} results)
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={page <= 1}
                            onClick={() => setPage((p) => Math.max(1, p - 1))}
                          >
                            <ChevronLeft className="h-3.5 w-3.5" />
                            Prev
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={page >= totalPages}
                            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                          >
                            Next
                            <ChevronRight className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 2: CUSTOMERS */}
                {!isLoading && activeTab === "customers" && (
                  <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
                    {customers.length === 0 ? (
                      <div className="p-10 text-center text-xs text-slate-400">
                        No matching customers found.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {customers.map((c) => (
                          <Link
                            key={c.id}
                            href={`/customers?q=${encodeURIComponent(c.primaryEmail)}`}
                            className="flex items-center justify-between px-5 py-3.5 hover:bg-blue-50/40 transition-colors"
                          >
                            <div>
                              <div className="text-sm font-bold text-slate-900">
                                {c.fullName}
                              </div>
                              <div className="text-xs text-slate-500">
                                {c.primaryEmail}
                                {c.companyName ? ` · ${c.companyName}` : ""}
                              </div>
                            </div>
                            <Badge variant="secondary">
                              {c.totalConversationsCount} tickets
                            </Badge>
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 3: KNOWLEDGE BASE */}
                {!isLoading && activeTab === "articles" && (
                  <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
                    {articles.length === 0 ? (
                      <div className="p-10 text-center text-xs text-slate-400">
                        No matching knowledge base articles found.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {articles.map((art) => (
                          <Link
                            key={art.id}
                            href="/knowledge-base"
                            className="flex items-start justify-between gap-4 px-5 py-3.5 hover:bg-blue-50/40 transition-colors"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                                <FileText className="h-3.5 w-3.5 text-blue-600" />
                                <span>{art.title}</span>
                              </div>
                              {art.excerpt && (
                                <p className="text-xs text-slate-500 line-clamp-2">
                                  {art.excerpt}
                                </p>
                              )}
                            </div>
                            <Badge variant="secondary">{art.status}</Badge>
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}

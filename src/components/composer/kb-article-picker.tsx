"use client";

import * as React from "react";
import {
  BookOpen,
  ExternalLink,
  FileText,
  Globe,
  Link2,
  Lock,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface KbPickerArticle {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  contentHtml: string;
  status: string;
  visibility: string;
  collectionName: string | null;
  categoryName: string | null;
  siteName: string | null;
  siteSlug: string | null;
  organizationSlug: string;
  linkedInConversationsCount: number;
}

interface KbArticlePickerProps {
  isOpen: boolean;
  onClose: () => void;
  composerMode: "reply" | "note";
  onInsertHtml: (html: string) => void;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function KbArticlePicker({
  isOpen,
  onClose,
  composerMode,
  onInsertHtml,
}: KbArticlePickerProps) {
  const [articles, setArticles] = React.useState<KbPickerArticle[]>([]);
  const [search, setSearch] = React.useState("");
  const [scopeFilter, setScopeFilter] = React.useState<
    "all" | "public" | "internal"
  >("all");
  const [selectedArticle, setSelectedArticle] =
    React.useState<KbPickerArticle | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);

  React.useEffect(() => {
    if (!isOpen) return;
    setIsLoading(true);
    fetch("/api/kb/articles?knowledgeBaseId=all")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.articles)) {
          setArticles(data.articles);
          if (data.articles.length > 0) {
            setSelectedArticle(data.articles[0]);
          }
        }
      })
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, [isOpen]);

  if (!isOpen) return null;

  const q = search.trim().toLowerCase();
  const filtered = articles.filter((art) => {
    if (
      scopeFilter === "public" &&
      !(art.visibility === "public" && art.status === "published")
    ) {
      return false;
    }
    if (scopeFilter === "internal" && art.visibility === "public") {
      return false;
    }
    if (!q) return true;
    return (
      art.title.toLowerCase().includes(q) ||
      (art.excerpt || "").toLowerCase().includes(q) ||
      art.contentHtml.toLowerCase().includes(q) ||
      (art.collectionName || "").toLowerCase().includes(q)
    );
  });

  const buildPublicUrl = (art: KbPickerArticle): string => {
    const origin =
      typeof window !== "undefined" ? window.location.origin : "";
    const kbSuffix = art.siteSlug
      ? `?kb=${encodeURIComponent(art.siteSlug)}`
      : "";
    return `${origin}/help/${encodeURIComponent(
      art.organizationSlug || "acme"
    )}/articles/${encodeURIComponent(art.slug)}${kbSuffix}`;
  };

  const trackArticleLinkUsage = (articleId: string) => {
    fetch(`/api/kb/articles/${articleId}/link`, { method: "POST" }).catch(
      () => {}
    );
  };

  const canSharePublicLink =
    selectedArticle?.visibility === "public" &&
    selectedArticle?.status === "published";

  const handleInsertLink = () => {
    if (!selectedArticle || !canSharePublicLink) return;
    const url = buildPublicUrl(selectedArticle);
    const html = `<p>Here is our guide on <a href="${url}" target="_blank" rel="noopener noreferrer">${escapeHtml(
      selectedArticle.title
    )}</a>.</p>`;
    trackArticleLinkUsage(selectedArticle.id);
    onInsertHtml(html);
    onClose();
  };

  const handleInsertContent = (useFullBody: boolean) => {
    if (!selectedArticle) return;

    const isRestricted =
      selectedArticle.visibility !== "public" ||
      selectedArticle.status !== "published";

    if (isRestricted && composerMode === "reply") {
      const confirmed = window.confirm(
        "This is an Internal SOP / non-public article intended for agents. Are you sure you want to insert its text into a public customer reply?"
      );
      if (!confirmed) return;
    }

    let html = "";
    if (useFullBody) {
      html = selectedArticle.contentHtml;
    } else {
      const summary = escapeHtml(
        selectedArticle.excerpt || selectedArticle.title
      );
      if (canSharePublicLink) {
        const url = buildPublicUrl(selectedArticle);
        html = `<p>${summary} (<a href="${url}" target="_blank" rel="noopener noreferrer">Read full guide: ${escapeHtml(
          selectedArticle.title
        )}</a>)</p>`;
      } else {
        html = `<p><strong>${escapeHtml(
          selectedArticle.title
        )}:</strong> ${summary}</p>`;
      }
    }

    trackArticleLinkUsage(selectedArticle.id);
    onInsertHtml(html);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
      <div className="flex h-[540px] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden animate-in fade-in zoom-in-95">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 bg-slate-50">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-emerald-600" />
            <span className="text-sm font-bold text-slate-800">
              Insert Knowledge Base Article or Internal SOP
            </span>
            {composerMode === "note" && (
              <Badge variant="warning">Internal Note Mode</Badge>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search + Scope Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-2.5 bg-white">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Public Docs & Internal Agent SOPs..."
              className="h-8 w-full rounded-md border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              autoFocus
            />
          </div>

          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
            {(
              [
                { id: "all", label: "All Articles" },
                { id: "public", label: "Public Docs" },
                { id: "internal", label: "Internal SOPs" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScopeFilter(tab.id)}
                className={cn(
                  "rounded-md px-2.5 py-1 font-semibold transition-colors cursor-pointer",
                  scopeFilter === tab.id
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-500 hover:text-slate-800"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Content: 2 Columns (List | Preview) */}
        <div className="grid flex-1 grid-cols-1 md:grid-cols-[280px_1fr] divide-y md:divide-y-0 md:divide-x divide-slate-200 overflow-hidden">
          {/* Left: Article list */}
          <div className="divide-y divide-slate-100 overflow-y-auto">
            {isLoading ? (
              <div className="p-8 text-center text-xs text-slate-400">
                Loading Knowledge Base...
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No matching articles found.
              </div>
            ) : (
              filtered.map((art) => {
                const isSelected = selectedArticle?.id === art.id;
                const isPublicLive =
                  art.visibility === "public" && art.status === "published";

                return (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => setSelectedArticle(art)}
                    className={cn(
                      "w-full p-3 text-left transition-colors cursor-pointer space-y-1.5",
                      isSelected
                        ? "bg-blue-50/70 border-l-2 border-blue-600"
                        : "hover:bg-slate-50"
                    )}
                  >
                    <div className="text-xs font-bold text-slate-900 line-clamp-2">
                      {art.title}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isPublicLive ? (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                          <Globe className="h-2.5 w-2.5" />
                          Public
                        </span>
                      ) : art.visibility === "internal" ? (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          <Lock className="h-2.5 w-2.5" />
                          Internal SOP
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          {art.status !== "published" ? "Draft" : "Private"}
                        </span>
                      )}

                      {art.collectionName && (
                        <span className="truncate text-[10px] text-slate-400">
                          {art.collectionName}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Right: Live Preview */}
          <div className="flex flex-col overflow-hidden bg-slate-50/50 p-4">
            {selectedArticle ? (
              <>
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      {selectedArticle.title}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <span>{selectedArticle.siteName || "Help Center"}</span>
                      {selectedArticle.collectionName && (
                        <span>› {selectedArticle.collectionName}</span>
                      )}
                      <span>
                        • Linked {selectedArticle.linkedInConversationsCount}×
                      </span>
                    </div>
                  </div>

                  {canSharePublicLink && (
                    <a
                      href={buildPublicUrl(selectedArticle)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-blue-600 hover:bg-blue-50"
                    >
                      <span>Open Live</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-700 shadow-2xs">
                  <div
                    dangerouslySetInnerHTML={{
                      __html: selectedArticle.contentHtml,
                    }}
                    className="prose prose-slate prose-xs max-w-none"
                  />
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-xs text-slate-400">
                Select an article to preview
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-2.5 bg-white">
          <div className="text-[11px] text-slate-500">
            {selectedArticle && !canSharePublicLink
              ? "🔒 Restricted article — public customer link disabled."
              : "Share a Help Center link or insert content directly into your draft."}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              className="h-8 text-xs"
            >
              Cancel
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!selectedArticle}
              onClick={() => handleInsertContent(false)}
              className="h-8 text-xs gap-1.5"
            >
              <FileText className="h-3.5 w-3.5 text-slate-600" />
              Insert Summary
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!selectedArticle}
              onClick={() => handleInsertContent(true)}
              className="h-8 text-xs gap-1.5"
            >
              <BookOpen className="h-3.5 w-3.5 text-emerald-600" />
              Insert Full Text
            </Button>

            <Button
              type="button"
              size="sm"
              disabled={!selectedArticle || !canSharePublicLink}
              onClick={handleInsertLink}
              className="h-8 bg-blue-600 hover:bg-blue-700 text-white text-xs gap-1.5"
            >
              <Link2 className="h-3.5 w-3.5" />
              Insert Article Link
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

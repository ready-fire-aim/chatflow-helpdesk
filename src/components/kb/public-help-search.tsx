"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FileText, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface SearchResultItem {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  collectionName: string | null;
  categoryName: string | null;
}

interface PublicHelpSearchProps {
  tenantSlug: string;
  kbSlug?: string;
  placeholder?: string;
}

export function PublicHelpSearch({
  tenantSlug,
  kbSlug,
  placeholder = "Search for answers (e.g. Gmail OAuth, billing invoice, SLA hours)...",
}: PublicHelpSearchProps) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<SearchResultItem[]>([]);
  const [searchLogId, setSearchLogId] = React.useState<string | null>(null);
  const [isSearching, setIsSearching] = React.useState(false);
  const [isOpen, setIsOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);
  const containerRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  React.useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setSearchLogId(null);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q, log: "1" });
      if (kbSlug) params.set("kb", kbSlug);

      fetch(`/api/public/help/${encodeURIComponent(tenantSlug)}/search?${params.toString()}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data) {
            setResults(data.results || []);
            setSearchLogId(data.searchLogId || null);
            setActiveIndex(0);
            setIsOpen(true);
          }
        })
        .catch(() => {})
        .finally(() => setIsSearching(false));
    }, 320);

    return () => clearTimeout(timer);
  }, [query, tenantSlug, kbSlug]);

  const navigateToResult = (item: SearchResultItem) => {
    if (searchLogId) {
      fetch(`/api/public/help/${encodeURIComponent(tenantSlug)}/search`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          searchLogId,
          clickedArticleId: item.id,
          kb: kbSlug,
        }),
      }).catch(() => {});
    }

    setIsOpen(false);
    const suffix = kbSlug ? `?kb=${encodeURIComponent(kbSlug)}` : "";
    router.push(`/help/${tenantSlug}/articles/${item.slug}${suffix}`);
  };

  return (
    <div ref={containerRef} className="relative mt-6 text-left">
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-3.5 h-4 w-4 text-slate-400" />
        <input
          type="search"
          value={query}
          onFocus={() => {
            if (query.trim().length >= 2) setIsOpen(true);
          }}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (!isOpen) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIndex((prev) =>
                Math.min(prev + 1, Math.max(0, results.length - 1))
              );
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex((prev) => Math.max(0, prev - 1));
            } else if (e.key === "Enter" && results[activeIndex]) {
              e.preventDefault();
              navigateToResult(results[activeIndex]);
            } else if (e.key === "Escape") {
              setIsOpen(false);
            }
          }}
          placeholder={placeholder}
          className="h-11 w-full rounded-xl bg-white pl-11 pr-10 text-sm text-slate-900 shadow-lg placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-white/60"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setResults([]);
              setIsOpen(false);
            }}
            className="absolute right-3.5 top-3.5 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {isOpen && query.trim().length >= 2 && (
        <div className="absolute left-0 right-0 z-30 mt-2 max-h-96 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 text-slate-800 shadow-2xl">
          {isSearching ? (
            <div className="px-4 py-6 text-center text-xs text-slate-400">
              Searching published articles...
            </div>
          ) : results.length === 0 ? (
            <div className="px-4 py-6 text-center space-y-1">
              <div className="text-xs font-semibold text-slate-700">
                No articles found for &ldquo;{query.trim()}&rdquo;
              </div>
              <p className="text-[11px] text-slate-400">
                Try different keywords or browse the collections below. We&apos;ve logged this topic so our team can add a guide!
              </p>
            </div>
          ) : (
            <div className="space-y-0.5">
              {results.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateToResult(item)}
                  className={cn(
                    "flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors cursor-pointer",
                    idx === activeIndex ? "bg-blue-50" : "hover:bg-slate-50"
                  )}
                >
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-900">
                      {item.title}
                    </div>
                    {item.excerpt && (
                      <div className="mt-0.5 line-clamp-1 text-[11px] text-slate-500">
                        {item.excerpt}
                      </div>
                    )}
                    {item.collectionName && (
                      <div className="mt-1 text-[10px] font-medium text-blue-600">
                        {item.collectionName}
                        {item.categoryName ? ` › ${item.categoryName}` : ""}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

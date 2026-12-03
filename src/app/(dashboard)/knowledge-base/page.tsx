"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircle,
  BookOpen,
  ExternalLink,
  Eye,
  FileText,
  Folder,
  FolderPlus,
  FolderTree,
  Globe,
  Layers,
  Lock,
  MessageSquare,
  Palette,
  Pencil,
  Plus,
  Search,
  Settings2,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import dynamic from "next/dynamic";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/components/providers/workspace-provider";
import { getCached, invalidateCached, setCached } from "@/lib/client-cache";
import type { KbCollectionOption } from "@/components/kb/kb-article-editor-drawer";

const KbArticleEditorDrawer = dynamic(
  () =>
    import("@/components/kb/kb-article-editor-drawer").then(
      (mod) => mod.KbArticleEditorDrawer
    ),
  { ssr: false }
);

interface KbSiteItem {
  id: string;
  name: string;
  slug: string;
  brandColor: string | null;
  heroTitle: string | null;
  heroSubtitle: string | null;
  customDomain: string | null;
  contactSupportEnabled: boolean;
  defaultVisibility: string;
  isActive: boolean;
}

interface KbCollectionRow extends KbCollectionOption {
  description: string | null;
  visibility: string;
  articlesCount: number;
  categories: Array<{
    id: string;
    name: string;
    slug: string;
    collectionId: string | null;
    articlesCount: number;
  }>;
}

interface KbArticleRow {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  status: string;
  visibility: string;
  collectionId: string | null;
  categoryId: string | null;
  collectionName: string | null;
  categoryName: string | null;
  viewsCount: number;
  helpfulCount: number;
  notHelpfulCount: number;
  helpfulPercent: number | null;
  linkedInConversationsCount: number;
  revisionNumber: number;
  updatedAt: string;
}

interface ZeroResultItem {
  query: string;
  count: number;
  lastSearchedAt: string;
}

interface RecentFeedbackItem {
  id: string;
  articleId: string;
  articleTitle: string;
  articleSlug: string;
  isHelpful: boolean;
  comment: string | null;
  createdAt: string;
}

export default function KnowledgeBaseAdminPage() {
  const { currentUser } = useWorkspace();
  const isAdmin =
    currentUser?.role?.toLowerCase().includes("admin") ||
    currentUser?.roleSlug === "admin";
  const canEditKb = isAdmin || Boolean(currentUser?.permissions?.["kb.edit"]);
  const canPublishKb =
    isAdmin || Boolean(currentUser?.permissions?.["kb.publish"]);

  const [sites, setSites] = React.useState<KbSiteItem[]>([]);
  const [activeSiteId, setActiveSiteId] = React.useState<string>("");
  const [organizationSlug, setOrganizationSlug] = React.useState("acme");

  const [collections, setCollections] = React.useState<KbCollectionRow[]>([]);
  const [allCategories, setAllCategories] = React.useState<
    Array<{ id: string; name: string; collectionId: string | null }>
  >([]);
  const [selectedCollectionId, setSelectedCollectionId] = React.useState<string>("all");
  const [selectedCategoryId, setSelectedCategoryId] = React.useState<string>("all");

  const [activeTab, setActiveTab] = React.useState<
    "all" | "published" | "drafts" | "internal" | "archived" | "gaps"
  >("all");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [articles, setArticles] = React.useState<KbArticleRow[]>([]);
  const [isLoadingArticles, setIsLoadingArticles] = React.useState(true);

  const [kpis, setKpis] = React.useState({
    publishedCount: 0,
    internalSopCount: 0,
    draftOrReviewCount: 0,
    collectionsCount: 0,
    totalViews: 0,
    totalHelpful: 0,
    totalNotHelpful: 0,
    helpfulScorePercent: null as number | null,
    totalLinkedInInbox: 0,
    zeroResultQueriesCount: 0,
  });
  const [zeroResultSearches, setZeroResultSearches] = React.useState<ZeroResultItem[]>([]);
  const [recentFeedback, setRecentFeedback] = React.useState<RecentFeedbackItem[]>([]);

  // Article Editor Drawer state
  const [isEditorOpen, setIsEditorOpen] = React.useState(false);
  const [editingArticleId, setEditingArticleId] = React.useState<string | null>(null);
  const [prefilledTitle, setPrefilledTitle] = React.useState("");

  // Collection / Category quick-create & edit modal
  const [showTreeModal, setShowTreeModal] = React.useState<
    "collection" | "category" | null
  >(null);
  const [editingTreeId, setEditingTreeId] = React.useState<string | null>(null);
  const [treeName, setTreeName] = React.useState("");
  const [treeDesc, setTreeDesc] = React.useState("");
  const [treeParentColId, setTreeParentColId] = React.useState("");
  const [treeParentCatId, setTreeParentCatId] = React.useState("");
  const [treeSortOrder, setTreeSortOrder] = React.useState(0);
  const [treeVisibility, setTreeVisibility] = React.useState("public");
  const [isSavingTree, setIsSavingTree] = React.useState(false);

  // Brand Portal Create / Settings modal
  const [siteModalMode, setSiteModalMode] = React.useState<
    "create" | "settings" | null
  >(null);
  const [siteName, setSiteName] = React.useState("");
  const [siteSlug, setSiteSlug] = React.useState("");
  const [siteBrandColor, setSiteBrandColor] = React.useState("#2563eb");
  const [siteHeroTitle, setSiteHeroTitle] = React.useState(
    "How can we help you today?"
  );
  const [siteHeroSubtitle, setSiteHeroSubtitle] = React.useState("");
  const [siteCustomDomain, setSiteCustomDomain] = React.useState("");
  const [siteDefaultVisibility, setSiteDefaultVisibility] =
    React.useState("public");
  const [siteContactSupportEnabled, setSiteContactSupportEnabled] =
    React.useState(true);
  const [isSavingSite, setIsSavingSite] = React.useState(false);

  const activeSite = React.useMemo(
    () => sites.find((s) => s.id === activeSiteId) || sites[0] || null,
    [sites, activeSiteId]
  );

  const loadSites = React.useCallback(async (options?: { force?: boolean }) => {
    const cacheKey = "kb:sites";
    if (options?.force) {
      invalidateCached(cacheKey);
    } else {
      const cached = getCached<{ sites: KbSiteItem[]; organizationSlug?: string }>(cacheKey, 20_000);
      if (cached) {
        setSites(cached.data.sites);
        if (cached.data.organizationSlug) setOrganizationSlug(cached.data.organizationSlug);
        if (cached.data.sites.length > 0) {
          setActiveSiteId((prev) =>
            prev && cached.data.sites.some((s) => s.id === prev)
              ? prev
              : cached.data.sites[0].id
          );
        }
        if (cached.isFresh) return;
      }
    }
    try {
      const res = await fetch("/api/kb/sites");
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.sites)) {
        setCached(cacheKey, {
          sites: data.sites,
          organizationSlug: data.organizationSlug,
        });
        setSites(data.sites);
        if (data.organizationSlug) setOrganizationSlug(data.organizationSlug);
        if (data.sites.length > 0) {
          setActiveSiteId((prev) =>
            prev && data.sites.some((s: KbSiteItem) => s.id === prev)
              ? prev
              : data.sites[0].id
          );
        }
      }
    } catch {}
  }, []);

  const loadTreeAndAnalytics = React.useCallback(
    (kbId: string, options?: { force?: boolean }) => {
      if (!kbId) return;
      const treeKey = `kb:tree:${kbId}`;
      const analyticsKey = `kb:analytics:${kbId}`;

      if (options?.force) {
        invalidateCached(treeKey);
        invalidateCached(analyticsKey);
      }

      const cachedTree = !options?.force
        ? getCached<{ collections: KbCollectionRow[]; categories: any[] }>(treeKey, 20_000)
        : null;
      if (cachedTree) {
        setCollections(cachedTree.data.collections);
        setAllCategories(cachedTree.data.categories);
      }

      if (!cachedTree || !cachedTree.isFresh) {
        fetch(`/api/kb/collections?knowledgeBaseId=${kbId}`)
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => {
            if (data) {
              const payload = {
                collections: data.collections || [],
                categories: data.categories || [],
              };
              setCached(treeKey, payload);
              setCollections(payload.collections);
              setAllCategories(payload.categories);
            }
          })
          .catch(() => {});
      }

      const cachedAnalytics = !options?.force
        ? getCached<{
            kpis: typeof kpis;
            zeroResultSearches: ZeroResultItem[];
            recentFeedback: RecentFeedbackItem[];
          }>(analyticsKey, 20_000)
        : null;
      if (cachedAnalytics) {
        setKpis(cachedAnalytics.data.kpis);
        setZeroResultSearches(cachedAnalytics.data.zeroResultSearches);
        setRecentFeedback(cachedAnalytics.data.recentFeedback);
      }

      if (!cachedAnalytics || !cachedAnalytics.isFresh) {
        fetch(`/api/kb/analytics?knowledgeBaseId=${kbId}`)
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => {
            if (data?.kpis) {
              const payload = {
                kpis: data.kpis,
                zeroResultSearches: data.zeroResultSearches || [],
                recentFeedback: data.recentFeedback || [],
              };
              setCached(analyticsKey, payload);
              setKpis(payload.kpis);
              setZeroResultSearches(payload.zeroResultSearches);
              setRecentFeedback(payload.recentFeedback);
            }
          })
          .catch(() => {});
      }
    },
    []
  );

  const loadArticles = React.useCallback(
    (options?: { force?: boolean }) => {
      if (!activeSiteId) return;

      const params = new URLSearchParams({ knowledgeBaseId: activeSiteId });
      if (selectedCollectionId !== "all") {
        params.set("collectionId", selectedCollectionId);
      }
      if (selectedCategoryId !== "all") {
        params.set("categoryId", selectedCategoryId);
      }
      if (activeTab === "published") {
        params.set("status", "published");
      } else if (activeTab === "drafts") {
        params.set("status", "drafts");
      } else if (activeTab === "internal") {
        params.set("visibility", "internal");
      } else if (activeTab === "archived") {
        params.set("status", "archived");
        params.set("includeArchived", "true");
      }
      if (searchQuery.trim()) {
        params.set("q", searchQuery.trim());
      }

      const cacheKey = `kb:articles:${params.toString()}`;
      if (options?.force) {
        invalidateCached("kb:articles:");
      }
      const cached = !options?.force
        ? getCached<KbArticleRow[]>(cacheKey, 20_000)
        : null;

      if (cached) {
        setArticles(cached.data);
        setIsLoadingArticles(false);
        if (cached.isFresh) return;
      } else if (!options?.force) {
        setIsLoadingArticles(true);
      }

      fetch(`/api/kb/articles?${params.toString()}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (Array.isArray(data?.articles)) {
            setCached(cacheKey, data.articles);
            setArticles(data.articles);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cached) setIsLoadingArticles(false);
        });
    },
    [
      activeSiteId,
      selectedCollectionId,
      selectedCategoryId,
      activeTab,
      searchQuery,
    ]
  );

  React.useEffect(() => {
    loadSites();
  }, [loadSites]);

  React.useEffect(() => {
    if (activeSiteId) {
      loadTreeAndAnalytics(activeSiteId);
    }
  }, [activeSiteId, loadTreeAndAnalytics]);

  React.useEffect(() => {
    if (activeSiteId && activeTab !== "gaps") {
      loadArticles();
    }
  }, [activeSiteId, activeTab, loadArticles]);

  const refreshAll = React.useCallback(() => {
    if (activeSiteId) {
      loadTreeAndAnalytics(activeSiteId, { force: true });
      loadArticles({ force: true });
    }
  }, [activeSiteId, loadTreeAndAnalytics, loadArticles]);

  const handleOpenSiteSettings = (mode: "create" | "settings") => {
    setSiteModalMode(mode);
    if (mode === "settings" && activeSite) {
      setSiteName(activeSite.name);
      setSiteSlug(activeSite.slug);
      setSiteBrandColor(activeSite.brandColor || "#2563eb");
      setSiteHeroTitle(activeSite.heroTitle || "How can we help you today?");
      setSiteHeroSubtitle(activeSite.heroSubtitle || "");
      setSiteCustomDomain(activeSite.customDomain || "");
      setSiteDefaultVisibility(activeSite.defaultVisibility || "public");
      setSiteContactSupportEnabled(activeSite.contactSupportEnabled ?? true);
    } else {
      setSiteName("");
      setSiteSlug("");
      setSiteBrandColor("#2563eb");
      setSiteHeroTitle("How can we help you today?");
      setSiteHeroSubtitle(
        "Search our official documentation, tutorials, and product guides."
      );
      setSiteCustomDomain("");
      setSiteDefaultVisibility("public");
      setSiteContactSupportEnabled(true);
    }
  };

  const handleSaveSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteName.trim()) return;
    setIsSavingSite(true);
    try {
      const isEdit = siteModalMode === "settings" && activeSite;
      const res = await fetch("/api/kb/sites", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: isEdit ? activeSite.id : undefined,
          name: siteName.trim(),
          slug: siteSlug.trim() || undefined,
          brandColor: siteBrandColor,
          heroTitle: siteHeroTitle.trim(),
          heroSubtitle: siteHeroSubtitle.trim() || null,
          customDomain: siteCustomDomain.trim() || null,
          defaultVisibility: siteDefaultVisibility,
          contactSupportEnabled: siteContactSupportEnabled,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.site) {
        setSiteModalMode(null);
        await loadSites({ force: true });
        setActiveSiteId(data.site.id);
      } else {
        alert(data.error || "Failed to save Help Center site.");
      }
    } finally {
      setIsSavingSite(false);
    }
  };

  const handleSaveTreeItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSiteId || !treeName.trim() || !showTreeModal) return;
    setIsSavingTree(true);
    try {
      const isEdit = Boolean(editingTreeId);
      const res = await fetch(
        isEdit
          ? `/api/kb/collections/${editingTreeId}`
          : "/api/kb/collections",
        {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            entityType: showTreeModal,
            knowledgeBaseId: activeSiteId,
            collectionId:
              showTreeModal === "category" ? treeParentColId || null : undefined,
            parentCategoryId:
              showTreeModal === "category" ? treeParentCatId || null : undefined,
            sortOrder: treeSortOrder,
            name: treeName.trim(),
            description: treeDesc.trim() || null,
            visibility: treeVisibility,
          }),
        }
      );
      if (res.ok) {
        setShowTreeModal(null);
        setEditingTreeId(null);
        setTreeName("");
        setTreeDesc("");
        loadTreeAndAnalytics(activeSiteId, { force: true });
        loadArticles({ force: true });
      }
    } finally {
      setIsSavingTree(false);
    }
  };

  const handleDeleteTreeItem = async (
    id: string,
    type: "collection" | "category",
    name: string
  ) => {
    if (!confirm(`Delete ${type} "${name}"? Articles inside will remain intact.`)) {
      return;
    }
    await fetch(`/api/kb/collections/${id}?type=${type}`, {
      method: "DELETE",
    }).catch(() => {});
    if (type === "collection" && selectedCollectionId === id) {
      setSelectedCollectionId("all");
    }
    if (type === "category" && selectedCategoryId === id) {
      setSelectedCategoryId("all");
    }
    loadTreeAndAnalytics(activeSiteId, { force: true });
    loadArticles({ force: true });
  };

  const publicPortalHref = activeSite
    ? `/help/${organizationSlug}?kb=${activeSite.slug}`
    : `/help/${organizationSlug}`;

  const statusBadgeVariant = (st: string) => {
    switch (st) {
      case "published":
        return "success" as const;
      case "approved":
        return "default" as const;
      case "in_review":
        return "warning" as const;
      default:
        return "secondary" as const;
    }
  };

  const formatStatusLabel = (st: string) => {
    switch (st) {
      case "in_review":
        return "In Review";
      default:
        return st.charAt(0).toUpperCase() + st.slice(1);
    }
  };

  const formatVisibilityLabel = (vis: string) => {
    if (vis === "internal") return "Internal (Agents Only)";
    if (vis === "private") return "Private";
    return "Public";
  };

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto bg-slate-50 p-6">
      <div className="mx-auto w-full max-w-7xl space-y-6">
        {/* Top Header + Multi-Brand Site Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-lg font-bold text-slate-900">
                Knowledge Base (Docs) &amp; Self-Service Portal
              </h1>

              {/* Multi-Brand Site Selector */}
              {sites.length > 0 && (
                <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 shadow-2xs">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{
                      backgroundColor: activeSite?.brandColor || "#2563eb",
                    }}
                  />
                  <select
                    value={activeSiteId}
                    onChange={(e) => {
                      setActiveSiteId(e.target.value);
                      setSelectedCollectionId("all");
                      setSelectedCategoryId("all");
                    }}
                    className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer"
                  >
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} (/{s.slug})
                      </option>
                    ))}
                  </select>
                  {canEditKb && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleOpenSiteSettings("settings")}
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                        title="Portal Branding & Settings"
                      >
                        <Settings2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenSiteSettings("create")}
                        className="rounded p-1 text-blue-600 hover:bg-blue-50 cursor-pointer"
                        title="Create Additional Brand Portal"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              )}
              {!canEditKb && (
                <Badge variant="secondary" className="text-[10px]">
                  Read-Only Access
                </Badge>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Manage multi-brand collections, categories, Tiptap rich-text articles, revision history, Public/Private/Internal visibility, and zero-result search logs.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" asChild>
              <Link href={publicPortalHref} target="_blank">
                <Globe className="h-3.5 w-3.5 text-blue-600" />
                View Public Help Center
                <ExternalLink className="h-3 w-3" />
              </Link>
            </Button>
            {canEditKb && (
              <Button
                onClick={() => {
                  setEditingArticleId(null);
                  setPrefilledTitle("");
                  setIsEditorOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                New Article
              </Button>
            )}
          </div>
        </div>

        {/* Live Analytics KPI Strip */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          {[
            {
              label: "Published Articles",
              value: String(kpis.publishedCount),
              sub: `Across ${kpis.collectionsCount} collections · ${kpis.internalSopCount} internal SOPs`,
              icon: BookOpen,
            },
            {
              label: "Total Article Views",
              value: kpis.totalViews.toLocaleString(),
              sub: `${kpis.totalLinkedInInbox} linked in inbox replies`,
              icon: Eye,
            },
            {
              label: "Helpful Vote Score",
              value:
                kpis.helpfulScorePercent !== null
                  ? `${kpis.helpfulScorePercent}%`
                  : "—",
              sub: `${kpis.totalHelpful} helpful / ${kpis.totalNotHelpful} not helpful`,
              icon: ThumbsUp,
            },
            {
              label: "Searches With No Results",
              value: String(kpis.zeroResultQueriesCount),
              sub:
                kpis.zeroResultQueriesCount > 0
                  ? "Click Content Gaps tab to write coverage"
                  : "All customer searches matched articles",
              icon: Search,
            },
          ].map((stat) => {
            const Icon = stat.icon;
            return (
              <div
                key={stat.label}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs"
              >
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{stat.label}</span>
                  <Icon className="h-4 w-4 text-blue-600" />
                </div>
                <div className="mt-2 text-xl font-bold text-slate-900">
                  {stat.value}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  {stat.sub}
                </div>
              </div>
            );
          })}
        </div>

        {/* Workspace Grid: Left Collections Tree + Right Articles / Content Gaps */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Sidebar: Collections & Categories */}
          <aside className="lg:col-span-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-4 h-fit">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <Layers className="h-4 w-4 text-blue-600" />
                <span>Collections</span>
              </div>
              {canEditKb && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTreeId(null);
                      setShowTreeModal("collection");
                      setTreeName("");
                      setTreeDesc("");
                      setTreeVisibility("public");
                    }}
                    className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-blue-600 hover:bg-blue-50 cursor-pointer"
                  >
                    + Collection
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTreeId(null);
                      setShowTreeModal("category");
                      setTreeName("");
                      setTreeDesc("");
                      setTreeParentColId(
                        selectedCollectionId !== "all"
                          ? selectedCollectionId
                          : collections[0]?.id || ""
                      );
                      setTreeVisibility("public");
                    }}
                    className="rounded p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
                    title="New Category"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setSelectedCollectionId("all");
                  setSelectedCategoryId("all");
                  if (activeTab === "gaps") setActiveTab("all");
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left font-medium cursor-pointer",
                  selectedCollectionId === "all" && selectedCategoryId === "all"
                    ? "bg-blue-50 text-blue-700 font-semibold"
                    : "text-slate-700 hover:bg-slate-100"
                )}
              >
                <span className="flex items-center gap-2">
                  <FolderTree className="h-3.5 w-3.5 text-blue-600" />
                  <span>All Collections</span>
                </span>
              </button>

              {collections.map((col) => {
                const isColSelected =
                  selectedCollectionId === col.id && selectedCategoryId === "all";
                return (
                  <div key={col.id} className="space-y-0.5">
                    <div
                      className={cn(
                        "group flex items-center justify-between rounded-md px-2.5 py-1.5",
                        isColSelected
                          ? "bg-blue-50 text-blue-700 font-semibold"
                          : "text-slate-700 hover:bg-slate-100"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCollectionId(col.id);
                          setSelectedCategoryId("all");
                          if (activeTab === "gaps") setActiveTab("all");
                        }}
                        className="flex flex-1 items-center gap-2 text-left min-w-0 cursor-pointer"
                      >
                        <BookOpen className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span className="truncate">{col.name}</span>
                        {col.visibility !== "public" && (
                          <Lock className="h-2.5 w-2.5 shrink-0 text-amber-600" />
                        )}
                      </button>
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-slate-400">
                          {col.articlesCount}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTreeId(col.id);
                            setShowTreeModal("collection");
                            setTreeName(col.name);
                            setTreeDesc(col.description || "");
                            setTreeVisibility(col.visibility || "public");
                          }}
                          className="hidden group-hover:inline-flex rounded p-0.5 text-slate-400 hover:text-blue-600 cursor-pointer"
                          title="Edit collection"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleDeleteTreeItem(col.id, "collection", col.name)
                          }
                          className="hidden group-hover:inline-flex rounded p-0.5 text-slate-400 hover:text-red-600 cursor-pointer"
                          title="Delete collection"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {/* Nested Categories */}
                    {col.categories.length > 0 && (
                      <div className="ml-4 border-l border-slate-200 pl-2 space-y-0.5">
                        {col.categories.map((cat) => {
                          const isCatSelected = selectedCategoryId === cat.id;
                          return (
                            <div
                              key={cat.id}
                              className={cn(
                                "group flex items-center justify-between rounded px-2 py-1 text-[11px]",
                                isCatSelected
                                  ? "bg-blue-50 text-blue-700 font-semibold"
                                  : "text-slate-600 hover:bg-slate-100"
                              )}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedCollectionId(col.id);
                                  setSelectedCategoryId(cat.id);
                                  if (activeTab === "gaps") setActiveTab("all");
                                }}
                                className="flex flex-1 items-center gap-1.5 text-left min-w-0 cursor-pointer"
                              >
                                <Folder className="h-3 w-3 shrink-0 text-slate-400" />
                                <span className="truncate">{cat.name}</span>
                              </button>
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-slate-400">
                                  {cat.articlesCount}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingTreeId(cat.id);
                                    setShowTreeModal("category");
                                    setTreeParentColId(col.id);
                                    setTreeName(cat.name);
                                    setTreeDesc("");
                                    setTreeVisibility("public");
                                  }}
                                  className="hidden group-hover:inline-flex rounded p-0.5 text-slate-400 hover:text-blue-600 cursor-pointer"
                                  title="Edit category"
                                >
                                  <Pencil className="h-2.5 w-2.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDeleteTreeItem(
                                      cat.id,
                                      "category",
                                      cat.name
                                    )
                                  }
                                  className="hidden group-hover:inline-flex rounded p-0.5 text-slate-400 hover:text-red-600 cursor-pointer"
                                  title="Delete category"
                                >
                                  <Trash2 className="h-2.5 w-2.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Right Main Workspace: Filter Tabs + Search + Table / Content Gaps */}
          <div className="lg:col-span-9 rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
            {/* Filter Tabs & Search Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="flex flex-wrap items-center gap-1">
                {[
                  { id: "all", label: "All Articles" },
                  { id: "published", label: `Published (${kpis.publishedCount})` },
                  {
                    id: "drafts",
                    label: `Drafts & Review (${kpis.draftOrReviewCount})`,
                  },
                  {
                    id: "internal",
                    label: `Internal SOPs (${kpis.internalSopCount})`,
                  },
                  {
                    id: "archived",
                    label: "Archived",
                  },
                  {
                    id: "gaps",
                    label: `Content Gaps (${kpis.zeroResultQueriesCount})`,
                  },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() =>
                      setActiveTab(
                        tab.id as
                          | "all"
                          | "published"
                          | "drafts"
                          | "internal"
                          | "archived"
                          | "gaps"
                      )
                    }
                    className={cn(
                      "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                      activeTab === tab.id
                        ? "bg-blue-600 text-white font-semibold"
                        : "text-slate-600 hover:bg-slate-100"
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {activeTab !== "gaps" && (
                <div className="relative w-60">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search title, body, keywords..."
                    className="h-7 w-full rounded border border-slate-200 bg-slate-50 pl-8 pr-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                  />
                </div>
              )}
            </div>

            {activeTab === "gaps" ? (
              <div className="p-5 space-y-6">
                {/* Zero-Result Customer Searches */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        Zero-Result Customer Searches
                      </h3>
                      <p className="text-xs text-slate-500">
                        Queries customers typed on your public Help Center that returned 0 published articles.
                      </p>
                    </div>
                  </div>

                  {zeroResultSearches.length === 0 ? (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
                      No zero-result customer searches recorded yet!
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                      {zeroResultSearches.map((item) => (
                        <div
                          key={item.query}
                          className="flex items-center justify-between px-4 py-2.5 text-xs"
                        >
                          <div className="flex items-center gap-2.5">
                            <AlertCircle className="h-4 w-4 text-amber-500" />
                            <div>
                              <span className="font-bold text-slate-900">
                                &ldquo;{item.query}&rdquo;
                              </span>
                              <span className="ml-2 text-slate-400">
                                Searched {item.count}x
                              </span>
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditingArticleId(null);
                              setPrefilledTitle(
                                item.query.charAt(0).toUpperCase() +
                                  item.query.slice(1)
                              );
                              setIsEditorOpen(true);
                            }}
                            className="h-7 text-xs text-blue-600"
                          >
                            <Plus className="h-3 w-3 mr-1" />
                            Write Article
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Recent Reader Feedback */}
                <div className="space-y-3 border-t border-slate-100 pt-5">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Recent Article Votes &amp; Reader Comments
                    </h3>
                    <p className="text-xs text-slate-500">
                      Live Helpful / Not Helpful feedback submitted by customers on your Help Center.
                    </p>
                  </div>

                  {recentFeedback.length === 0 ? (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
                      No reader votes submitted yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                      {recentFeedback.map((fb) => (
                        <div
                          key={fb.id}
                          className="flex items-start justify-between gap-3 px-4 py-3 text-xs"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              {fb.isHelpful ? (
                                <Badge variant="success">
                                  <ThumbsUp className="h-3 w-3 mr-1" />
                                  Helpful
                                </Badge>
                              ) : (
                                <Badge variant="danger">
                                  <ThumbsDown className="h-3 w-3 mr-1" />
                                  Not Helpful
                                </Badge>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingArticleId(fb.articleId);
                                  setIsEditorOpen(true);
                                }}
                                className="font-bold text-slate-900 hover:text-blue-600 hover:underline cursor-pointer"
                              >
                                {fb.articleTitle}
                              </button>
                            </div>
                            {fb.comment && (
                              <p className="text-slate-600 pl-1">
                                &ldquo;{fb.comment}&rdquo;
                              </p>
                            )}
                          </div>
                          <span className="shrink-0 text-[11px] text-slate-400">
                            {new Date(fb.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Article Title</th>
                      <th className="px-4 py-3">Collection / Category</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Visibility</th>
                      <th className="px-4 py-3">Views &amp; Helpful</th>
                      <th className="px-4 py-3 text-right">Linked in Inbox</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {isLoadingArticles ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="px-4 py-10 text-center text-slate-400"
                        >
                          Loading Knowledge Base articles from PostgreSQL...
                        </td>
                      </tr>
                    ) : articles.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="px-4 py-12 text-center space-y-2"
                        >
                          <div className="font-semibold text-slate-700">
                            No articles match this filter
                          </div>
                          <p className="text-slate-400">
                            Click &ldquo;New Article&rdquo; to author a public Help Center guide or an Internal SOP for agents.
                          </p>
                        </td>
                      </tr>
                    ) : (
                      articles.map((art) => (
                        <tr
                          key={art.id}
                          onClick={() => {
                            if (!canEditKb) return;
                            setEditingArticleId(art.id);
                            setIsEditorOpen(true);
                          }}
                          className={cn(
                            "transition-colors",
                            canEditKb
                              ? "hover:bg-blue-50/40 cursor-pointer"
                              : "hover:bg-slate-50"
                          )}
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2 font-semibold text-slate-900">
                              <FileText className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                              <span className="line-clamp-1">{art.title}</span>
                              <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                                v{art.revisionNumber}
                              </span>
                            </div>
                            {art.excerpt && (
                              <div className="mt-0.5 pl-5.5 text-[11px] text-slate-400 line-clamp-1">
                                {art.excerpt}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            <div className="font-medium">
                              {art.collectionName || "Uncategorized"}
                            </div>
                            {art.categoryName && (
                              <div className="text-[11px] text-slate-400">
                                {art.categoryName}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant={statusBadgeVariant(art.status)}>
                              {formatStatusLabel(art.status)}
                            </Badge>
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-flex items-center gap-1 text-slate-700">
                              {art.visibility !== "public" && (
                                <Lock className="h-3 w-3 text-amber-600" />
                              )}
                              {formatVisibilityLabel(art.visibility)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600">
                            {art.viewsCount} views ·{" "}
                            {art.helpfulPercent !== null
                              ? `${art.helpfulPercent}%`
                              : "—"}
                          </td>
                          <td className="px-4 py-3 text-right font-medium text-blue-600">
                            <span className="inline-flex items-center gap-1.5">
                              <span>
                                {art.linkedInConversationsCount} replies
                              </span>
                              {canEditKb && (
                                <Pencil className="h-3 w-3 text-slate-400" />
                              )}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Article Editor Slide-Over Studio */}
      {activeSite && canEditKb && (
        <KbArticleEditorDrawer
          isOpen={isEditorOpen}
          articleId={editingArticleId}
          initialTitle={prefilledTitle}
          knowledgeBaseId={activeSite.id}
          siteSlug={activeSite.slug}
          organizationSlug={organizationSlug}
          collections={collections}
          canPublish={canPublishKb}
          categories={allCategories}
          availableArticles={articles}
          onClose={() => setIsEditorOpen(false)}
          onSaved={refreshAll}
        />
      )}

      {/* Create / Edit Collection or Category Modal */}
      {showTreeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                {editingTreeId
                  ? showTreeModal === "collection"
                    ? "Edit Collection"
                    : "Edit Category"
                  : showTreeModal === "collection"
                  ? "New Collection"
                  : "New Category"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowTreeModal(null);
                  setEditingTreeId(null);
                }}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTreeItem} className="space-y-3 text-xs">
              {showTreeModal === "category" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Parent Collection *
                    </label>
                    <select
                      required
                      value={treeParentColId}
                      onChange={(e) => {
                        setTreeParentColId(e.target.value);
                        setTreeParentCatId("");
                      }}
                      className="h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                    >
                      <option value="">Select collection...</option>
                      {collections.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Parent Category (Optional Subcategory)
                    </label>
                    <select
                      value={treeParentCatId}
                      onChange={(e) => setTreeParentCatId(e.target.value)}
                      className="h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                    >
                      <option value="">Top-Level Category</option>
                      {allCategories
                        .filter(
                          (cat) =>
                            cat.id !== editingTreeId &&
                            (!treeParentColId ||
                              cat.collectionId === treeParentColId)
                        )
                        .map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_96px]">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Name *
                  </label>
                  <Input
                    required
                    value={treeName}
                    onChange={(e) => setTreeName(e.target.value)}
                    placeholder={
                      showTreeModal === "collection"
                        ? "e.g. Billing & Subscriptions"
                        : "e.g. Invoices & Tax Receipts"
                    }
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Sort Order
                  </label>
                  <Input
                    type="number"
                    value={treeSortOrder}
                    onChange={(e) => setTreeSortOrder(Number(e.target.value) || 0)}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={treeDesc}
                  onChange={(e) => setTreeDesc(e.target.value)}
                  placeholder="Short description shown on the public Help Center card..."
                  className="w-full rounded border border-slate-200 bg-white p-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Visibility
                </label>
                <select
                  value={treeVisibility}
                  onChange={(e) => setTreeVisibility(e.target.value)}
                  className="h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                >
                  <option value="public">Public (Help Center)</option>
                  <option value="internal">Internal (Agents Only)</option>
                  <option value="private">Private</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setShowTreeModal(null);
                    setEditingTreeId(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSavingTree || !treeName.trim()}
                >
                  {isSavingTree
                    ? "Saving..."
                    : editingTreeId
                    ? "Save Changes"
                    : "Create"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Multi-Brand Portal Create / Settings Modal */}
      {siteModalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Palette className="h-4 w-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  {siteModalMode === "create"
                    ? "Create Brand Help Center Portal"
                    : "Help Center Branding & Settings"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSiteModalMode(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSite} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Portal Brand Name *
                  </label>
                  <Input
                    required
                    value={siteName}
                    onChange={(e) => setSiteName(e.target.value)}
                    placeholder="e.g. WooNinjas Docs"
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Portal Slug
                  </label>
                  <Input
                    value={siteSlug}
                    onChange={(e) => setSiteSlug(e.target.value)}
                    placeholder="wooninjas-docs"
                    className="h-8 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Brand Theme Color
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={siteBrandColor}
                      onChange={(e) => setSiteBrandColor(e.target.value)}
                      className="h-8 w-11 cursor-pointer rounded border border-slate-200 p-0.5"
                    />
                    <Input
                      value={siteBrandColor}
                      onChange={(e) => setSiteBrandColor(e.target.value)}
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Custom Domain (Optional)
                  </label>
                  <Input
                    value={siteCustomDomain}
                    onChange={(e) => setSiteCustomDomain(e.target.value)}
                    placeholder="docs.company.com"
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Hero Headline
                </label>
                <Input
                  value={siteHeroTitle}
                  onChange={(e) => setSiteHeroTitle(e.target.value)}
                  placeholder="How can we help you today?"
                  className="h-8 text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Hero Subtitle
                </label>
                <Input
                  value={siteHeroSubtitle}
                  onChange={(e) => setSiteHeroSubtitle(e.target.value)}
                  placeholder="Search our official documentation, tutorials, and product guides."
                  className="h-8 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 items-center pt-1">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Default Article Visibility
                  </label>
                  <select
                    value={siteDefaultVisibility}
                    onChange={(e) => setSiteDefaultVisibility(e.target.value)}
                    className="h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                  >
                    <option value="public">Public (Help Center)</option>
                    <option value="internal">Internal (Agents Only)</option>
                    <option value="private">Private</option>
                  </select>
                </div>

                <label className="flex items-center gap-2 pt-4 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={siteContactSupportEnabled}
                    onChange={(e) =>
                      setSiteContactSupportEnabled(e.target.checked)
                    }
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>Show &ldquo;Contact Support&rdquo; CTA on Portal</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSiteModalMode(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSavingSite || !siteName.trim()}
                >
                  {isSavingSite
                    ? "Saving..."
                    : siteModalMode === "create"
                    ? "Create Portal"
                    : "Save Portal Settings"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

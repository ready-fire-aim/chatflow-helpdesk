"use client";

import * as React from "react";
import {
  BookOpen,
  Check,
  Clock,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  History,
  Lock,
  MessageSquare,
  Paperclip,
  RotateCcw,
  Save,
  Settings2,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { TiptapEditor } from "@/components/composer/tiptap-editor";
import { cn } from "@/lib/utils";

export interface KbCollectionOption {
  id: string;
  name: string;
  slug: string;
  categories?: Array<{ id: string; name: string; collectionId: string | null }>;
}

interface RevisionItem {
  id: string;
  revisionNumber: number;
  title: string;
  contentHtml: string;
  changeSummary: string | null;
  createdAt: string;
  editorName: string | null;
}

interface FeedbackItem {
  id: string;
  isHelpful: boolean;
  comment: string | null;
  createdAt: string;
}

interface KbAttachmentItem {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  signedUrl: string;
}

interface KbArticleEditorDrawerProps {
  isOpen: boolean;
  articleId: string | null; // null = creating new article
  initialTitle?: string;
  knowledgeBaseId: string;
  siteSlug: string;
  organizationSlug: string;
  collections: KbCollectionOption[];
  categories: Array<{ id: string; name: string; collectionId: string | null }>;
  availableArticles?: Array<{ id: string; title: string; visibility: string }>;
  canPublish?: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export function KbArticleEditorDrawer({
  isOpen,
  articleId,
  initialTitle = "",
  knowledgeBaseId,
  siteSlug,
  organizationSlug,
  collections,
  categories,
  availableArticles = [],
  canPublish = true,
  onClose,
  onSaved,
}: KbArticleEditorDrawerProps) {
  const [isLoading, setIsLoading] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const [isRestoringId, setIsRestoringId] = React.useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = React.useState<
    "settings" | "revisions" | "feedback"
  >("settings");

  // Article form fields
  const [title, setTitle] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [excerpt, setExcerpt] = React.useState("");
  const [contentHtml, setContentHtml] = React.useState("");
  const [status, setStatus] = React.useState("draft");
  const [visibility, setVisibility] = React.useState("public");
  const [collectionId, setCollectionId] = React.useState("");
  const [categoryId, setCategoryId] = React.useState("");
  const [seoTitle, setSeoTitle] = React.useState("");
  const [seoDescription, setSeoDescription] = React.useState("");
  const [keywordsInput, setKeywordsInput] = React.useState("");
  const [relatedArticleIds, setRelatedArticleIds] = React.useState<string[]>([]);
  const [scheduledPublishAt, setScheduledPublishAt] = React.useState("");
  const [changeSummary, setChangeSummary] = React.useState("");

  // Revisions, attachments & feedback
  const [revisions, setRevisions] = React.useState<RevisionItem[]>([]);
  const [previewRevision, setPreviewRevision] = React.useState<RevisionItem | null>(null);
  const [feedbackList, setFeedbackList] = React.useState<FeedbackItem[]>([]);
  const [attachments, setAttachments] = React.useState<KbAttachmentItem[]>([]);
  const [isUploadingAttachment, setIsUploadingAttachment] = React.useState(false);
  const attachmentInputRef = React.useRef<HTMLInputElement | null>(null);
  const [helpfulCount, setHelpfulCount] = React.useState(0);
  const [notHelpfulCount, setNotHelpfulCount] = React.useState(0);

  const loadArticle = React.useCallback((id: string) => {
    setIsLoading(true);
    fetch(`/api/kb/articles/${id}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.article) {
          const a = data.article;
          setTitle(a.title || "");
          setSlug(a.slug || "");
          setExcerpt(a.excerpt || "");
          setContentHtml(a.contentHtml || "");
          setStatus(a.status || "draft");
          setVisibility(a.visibility || "public");
          setCollectionId(a.collectionId || "");
          setCategoryId(a.categoryId || "");
          setSeoTitle(a.seoTitle || "");
          setSeoDescription(a.seoDescription || "");
          setKeywordsInput(Array.isArray(a.keywords) ? a.keywords.join(", ") : "");
          setRelatedArticleIds(
            Array.isArray(a.relatedArticleIds) ? a.relatedArticleIds : []
          );
          setScheduledPublishAt(
            a.scheduledPublishAt
              ? new Date(a.scheduledPublishAt).toISOString().slice(0, 16)
              : ""
          );
          setHelpfulCount(Number(a.helpfulCount || 0));
          setNotHelpfulCount(Number(a.notHelpfulCount || 0));
          setRevisions(data.revisions || []);
          setFeedbackList(data.feedback || []);
          setAttachments(data.attachments || []);
          setChangeSummary("");
          setPreviewRevision(null);
        }
      })
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, []);

  React.useEffect(() => {
    if (!isOpen) return;
    setInspectorTab("settings");
    setPreviewRevision(null);

    if (articleId) {
      loadArticle(articleId);
    } else {
      setTitle(initialTitle);
      setSlug("");
      setExcerpt("");
      setContentHtml("");
      setStatus("draft");
      setVisibility("public");
      setCollectionId(collections[0]?.id || "");
      setCategoryId("");
      setSeoTitle("");
      setSeoDescription("");
      setKeywordsInput("");
      setRelatedArticleIds([]);
      setScheduledPublishAt("");
      setChangeSummary("");
      setRevisions([]);
      setFeedbackList([]);
      setAttachments([]);
      setHelpfulCount(0);
      setNotHelpfulCount(0);
    }
  }, [isOpen, articleId, initialTitle, collections, loadArticle]);

  const handleUploadImage = async (file: File): Promise<string | null> => {
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/storage/upload", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (res.ok && data?.attachment?.signedUrl) {
        return data.attachment.signedUrl;
      }
    } catch {}
    return null;
  };

  const handleSave = async (overrideStatus?: string) => {
    if (!title.trim()) {
      alert("Article title is required.");
      return;
    }

    setIsSaving(true);
    const targetStatus = overrideStatus || status;

    try {
      const payload = {
        knowledgeBaseId,
        title: title.trim(),
        slug: slug.trim() || undefined,
        excerpt: excerpt.trim() || undefined,
        contentHtml: contentHtml || "<p></p>",
        status: targetStatus,
        visibility,
        collectionId: collectionId || null,
        categoryId: categoryId || null,
        seoTitle: seoTitle.trim() || null,
        seoDescription: seoDescription.trim() || null,
        keywords: keywordsInput
          .split(",")
          .map((k) => k.trim())
          .filter(Boolean),
        relatedArticleIds,
        scheduledPublishAt:
          targetStatus === "scheduled" && scheduledPublishAt
            ? new Date(scheduledPublishAt).toISOString()
            : null,
        changeSummary: changeSummary.trim() || undefined,
      };

      const res = await fetch(
        articleId ? `/api/kb/articles/${articleId}` : "/api/kb/articles",
        {
          method: articleId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );

      const data = await res.json();
      if (res.ok) {
        onSaved();
        if (articleId) {
          loadArticle(articleId);
        } else {
          onClose();
        }
      } else {
        alert(data.error || "Failed to save article.");
      }
    } catch {
      alert("Network error while saving article.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRestoreRevision = async (rev: RevisionItem) => {
    if (!articleId) return;
    setIsRestoringId(rev.id);
    try {
      const res = await fetch(
        `/api/kb/articles/${articleId}/revisions/restore`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revisionId: rev.id }),
        }
      );
      const data = await res.json();
      if (res.ok) {
        setPreviewRevision(null);
        loadArticle(articleId);
        onSaved();
      } else {
        alert(data.error || "Failed to restore revision.");
      }
    } catch {
      alert("Network error restoring revision.");
    } finally {
      setIsRestoringId(null);
    }
  };

  const handleArchiveOrDelete = async (permanent: boolean) => {
    if (!articleId) return;
    if (
      !confirm(
        permanent
          ? "Permanently delete this article and all its revisions?"
          : "Archive this article? It will be hidden from the public Help Center."
      )
    ) {
      return;
    }

    const res = await fetch(
      `/api/kb/articles/${articleId}${permanent ? "?permanent=true" : ""}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      onSaved();
      onClose();
    }
  };

  if (!isOpen) return null;

  const filteredCategories = collectionId
    ? categories.filter((c) => !c.collectionId || c.collectionId === collectionId)
    : categories;

  const publicUrl = slug
    ? `/help/${organizationSlug}/articles/${slug}?kb=${siteSlug}`
    : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-6xl flex-col bg-white shadow-2xl">
        {/* Top Studio Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  {articleId ? "Edit Knowledge Base Article" : "New Knowledge Base Article"}
                </h2>
                {revisions.length > 0 && (
                  <Badge variant="secondary">
                    v{revisions[0].revisionNumber}
                  </Badge>
                )}
                {visibility === "internal" && (
                  <Badge variant="warning">Internal SOP (Agents Only)</Badge>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                Rich-text Tiptap studio with automatic version snapshots &amp; SEO metadata
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {articleId && status === "published" && visibility === "public" && publicUrl && (
              <a
                href={publicUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-blue-600 hover:bg-blue-50"
              >
                <Globe className="h-3.5 w-3.5" />
                <span>Open Live Article</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSaving}
              onClick={() => handleSave()}
            >
              <Save className="h-3.5 w-3.5 mr-1" />
              {isSaving ? "Saving..." : "Save"}
            </Button>

            {canPublish && status !== "published" && (
              <Button
                type="button"
                size="sm"
                disabled={isSaving}
                onClick={() => handleSave("published")}
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <Check className="h-3.5 w-3.5 mr-1" />
                Save &amp; Publish
              </Button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="ml-1 rounded p-1.5 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main 2-Column Body: Editor Canvas + Right Inspector */}
        {isLoading ? (
          <div className="flex flex-1 items-center justify-center text-xs text-slate-400">
            Loading article &amp; revision history from PostgreSQL...
          </div>
        ) : (
          <div className="flex flex-1 overflow-hidden">
            {/* Left / Center Authoring Canvas */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Article Title *
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Connecting Multiple Google Workspace Mailboxes via OAuth 2.0"
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    URL Slug (auto-generated if blank)
                  </label>
                  <Input
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    placeholder="connecting-google-workspace-mailboxes"
                    className="h-8 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Short Summary / Excerpt
                  </label>
                  <Input
                    value={excerpt}
                    onChange={(e) => setExcerpt(e.target.value)}
                    placeholder="1-sentence summary shown in search results & cards..."
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              {previewRevision ? (
                <div className="rounded-xl border-2 border-amber-300 bg-amber-50/40 p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-amber-200 pb-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                      <Eye className="h-4 w-4 text-amber-600" />
                      <span>
                        Previewing Historical Snapshot v{previewRevision.revisionNumber} —{" "}
                        {previewRevision.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="amber"
                        disabled={isRestoringId === previewRevision.id}
                        onClick={() => handleRestoreRevision(previewRevision)}
                      >
                        <RotateCcw className="h-3.5 w-3.5 mr-1" />
                        Restore v{previewRevision.revisionNumber}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setPreviewRevision(null)}
                      >
                        Back to Current Draft
                      </Button>
                    </div>
                  </div>
                  <div
                    className="prose prose-sm max-w-none rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-800"
                    dangerouslySetInnerHTML={{
                      __html: previewRevision.contentHtml,
                    }}
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Article Body (Rich-Text, Code Blocks, Links &amp; Screenshots)
                  </label>
                  <TiptapEditor
                    contentHtml={contentHtml}
                    onChange={(html) => setContentHtml(html)}
                    onUploadImage={handleUploadImage}
                    showHeadings
                    minHeight="340px"
                    placeholder="Write step-by-step instructions, add H2/H3 section headings, code snippets, or paste screenshots..."
                  />
                </div>
              )}

              {articleId && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Revision Note (saved in version history when content changes)
                  </label>
                  <Input
                    value={changeSummary}
                    onChange={(e) => setChangeSummary(e.target.value)}
                    placeholder="e.g. Added OAuth redirect URI troubleshooting steps"
                    className="h-8 text-xs"
                  />
                </div>
              )}
            </div>

            {/* Right Inspector Sidebar */}
            <aside className="flex w-88 shrink-0 flex-col border-l border-slate-200 bg-slate-50/70">
              {/* Inspector Tabs */}
              <div className="grid grid-cols-3 border-b border-slate-200 bg-white text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setInspectorTab("settings")}
                  className={cn(
                    "flex items-center justify-center gap-1.5 py-2.5 border-b-2 cursor-pointer",
                    inspectorTab === "settings"
                      ? "border-blue-600 text-blue-600"
                      : "border-transparent text-slate-500 hover:text-slate-800"
                  )}
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  <span>Publishing</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab("revisions")}
                  className={cn(
                    "flex items-center justify-center gap-1.5 py-2.5 border-b-2 cursor-pointer",
                    inspectorTab === "revisions"
                      ? "border-blue-600 text-blue-600"
                      : "border-transparent text-slate-500 hover:text-slate-800"
                  )}
                >
                  <History className="h-3.5 w-3.5" />
                  <span>Revisions ({revisions.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab("feedback")}
                  className={cn(
                    "flex items-center justify-center gap-1.5 py-2.5 border-b-2 cursor-pointer",
                    inspectorTab === "feedback"
                      ? "border-blue-600 text-blue-600"
                      : "border-transparent text-slate-500 hover:text-slate-800"
                  )}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>Votes</span>
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
                {inspectorTab === "settings" && (
                  <>
                    <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3">
                      <div className="font-bold text-slate-800">
                        Lifecycle &amp; Access Control
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          Publishing Status
                        </label>
                        <select
                          value={status}
                          onChange={(e) => setStatus(e.target.value)}
                          className="h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                        >
                          <option value="draft">Draft</option>
                          <option value="in_review">In Review</option>
                          {canPublish && <option value="approved">Approved</option>}
                          {canPublish && <option value="published">Published</option>}
                          {canPublish && <option value="scheduled">Scheduled</option>}
                          <option value="archived">Archived</option>
                        </select>
                      </div>

                      {status === "scheduled" && (
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                            Scheduled Publish Date &amp; Time
                          </label>
                          <Input
                            type="datetime-local"
                            value={scheduledPublishAt}
                            onChange={(e) => setScheduledPublishAt(e.target.value)}
                            className="h-8 text-xs"
                          />
                        </div>
                      )}

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          Visibility Scope
                        </label>
                        <select
                          value={visibility}
                          onChange={(e) => setVisibility(e.target.value)}
                          className="h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                        >
                          <option value="public">
                            Public — Visible on Help Center
                          </option>
                          <option value="internal">
                            Internal SOP — Logged-in Agents Only
                          </option>
                          <option value="private">
                            Private — Restricted Access
                          </option>
                        </select>
                        {visibility !== "public" && (
                          <div className="mt-1.5 flex items-start gap-1.5 rounded bg-amber-50 p-2 text-[11px] text-amber-900">
                            <Lock className="h-3.5 w-3.5 shrink-0 text-amber-600 mt-0.5" />
                            <span>
                              Excluded from public Help Center &amp; customer search. Available inside the Inbox Composer KB Picker.
                            </span>
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          Collection
                        </label>
                        <select
                          value={collectionId}
                          onChange={(e) => {
                            setCollectionId(e.target.value);
                            setCategoryId("");
                          }}
                          className="h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                        >
                          <option value="">Uncategorized</option>
                          {collections.map((col) => (
                            <option key={col.id} value={col.id}>
                              {col.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          Category
                        </label>
                        <select
                          value={categoryId}
                          onChange={(e) => setCategoryId(e.target.value)}
                          className="h-8 w-full rounded border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                        >
                          <option value="">None</option>
                          {filteredCategories.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* SEO Metadata Card */}
                    <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3">
                      <div className="font-bold text-slate-800">
                        SEO &amp; Search Keywords
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          SEO Meta Title
                        </label>
                        <Input
                          value={seoTitle}
                          onChange={(e) => setSeoTitle(e.target.value)}
                          placeholder={title || "Meta title..."}
                          className="h-8 text-xs"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          SEO Meta Description
                        </label>
                        <textarea
                          rows={2}
                          value={seoDescription}
                          onChange={(e) => setSeoDescription(e.target.value)}
                          placeholder="Search engine snippet..."
                          className="w-full rounded border border-slate-200 bg-white p-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                          Search Keywords (comma-separated)
                        </label>
                        <Input
                          value={keywordsInput}
                          onChange={(e) => setKeywordsInput(e.target.value)}
                          placeholder="oauth, gmail, pubsub, billing"
                          className="h-8 text-xs"
                        />
                      </div>

                      {availableArticles.filter((a) => a.id !== articleId).length >
                        0 && (
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                            Related Articles (shown on public article sidebar)
                          </label>
                          <div className="max-h-32 overflow-y-auto rounded border border-slate-200 bg-slate-50 p-2 space-y-1">
                            {availableArticles
                              .filter((a) => a.id !== articleId)
                              .map((candidate) => {
                                const checked = relatedArticleIds.includes(
                                  candidate.id
                                );
                                return (
                                  <label
                                    key={candidate.id}
                                    className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) => {
                                        if (e.target.checked) {
                                          setRelatedArticleIds((prev) => [
                                            ...prev,
                                            candidate.id,
                                          ]);
                                        } else {
                                          setRelatedArticleIds((prev) =>
                                            prev.filter((id) => id !== candidate.id)
                                          );
                                        }
                                      }}
                                      className="h-3.5 w-3.5 rounded border-slate-300"
                                    />
                                    <span className="truncate">
                                      {candidate.title}
                                    </span>
                                  </label>
                                );
                              })}
                          </div>
                        </div>
                      )}
                    </div>

                    {articleId && (
                      <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-800">
                            Article Attachments ({attachments.length})
                          </span>
                          <input
                            ref={attachmentInputRef}
                            type="file"
                            className="hidden"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (!file || !articleId) return;
                              setIsUploadingAttachment(true);
                              try {
                                const fd = new FormData();
                                fd.append("file", file);
                                const res = await fetch(
                                  `/api/kb/articles/${articleId}/attachments`,
                                  { method: "POST", body: fd }
                                );
                                const data = await res.json();
                                if (res.ok && data?.attachment) {
                                  setAttachments((prev) => [
                                    data.attachment,
                                    ...prev,
                                  ]);
                                }
                              } finally {
                                setIsUploadingAttachment(false);
                                if (attachmentInputRef.current) {
                                  attachmentInputRef.current.value = "";
                                }
                              }
                            }}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isUploadingAttachment}
                            onClick={() => attachmentInputRef.current?.click()}
                            className="h-6 px-2 text-[11px]"
                          >
                            <Paperclip className="h-3 w-3 mr-1" />
                            {isUploadingAttachment ? "Uploading..." : "Attach File"}
                          </Button>
                        </div>

                        {attachments.length === 0 ? (
                          <div className="text-[11px] text-slate-400">
                            No downloadable files attached to this article.
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {attachments.map((att) => (
                              <div
                                key={att.id}
                                className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px]"
                              >
                                <a
                                  href={att.signedUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="flex items-center gap-1.5 truncate font-medium text-blue-600 hover:underline"
                                >
                                  <FileText className="h-3 w-3 shrink-0" />
                                  <span className="truncate">{att.fileName}</span>
                                </a>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await fetch(
                                      `/api/kb/articles/${articleId}/attachments?attachmentId=${att.id}`,
                                      { method: "DELETE" }
                                    );
                                    setAttachments((prev) =>
                                      prev.filter((item) => item.id !== att.id)
                                    );
                                  }}
                                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                                  title="Remove attachment"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {articleId && (
                      <div className="rounded-lg border border-red-200 bg-red-50/40 p-3 space-y-2">
                        <div className="flex items-center gap-1.5 font-bold text-red-900">
                          <ShieldAlert className="h-3.5 w-3.5 text-red-600" />
                          <span>Danger Zone</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleArchiveOrDelete(false)}
                            className="h-7 text-[11px]"
                          >
                            Archive
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleArchiveOrDelete(true)}
                            className="h-7 border-red-200 text-[11px] text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="h-3 w-3 mr-1" />
                            Delete
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {inspectorTab === "revisions" && (
                  <div className="space-y-2.5">
                    {!articleId ? (
                      <div className="rounded-lg border border-slate-200 bg-white p-4 text-center text-slate-400">
                        Save this article first to start recording automatic revision snapshots.
                      </div>
                    ) : revisions.length === 0 ? (
                      <div className="rounded-lg border border-slate-200 bg-white p-4 text-center text-slate-400">
                        No revisions recorded yet. Your next edit will snapshot v1 &amp; v2 automatically.
                      </div>
                    ) : (
                      revisions.map((rev, idx) => (
                        <div
                          key={rev.id}
                          className={cn(
                            "rounded-lg border bg-white p-3 space-y-2",
                            previewRevision?.id === rev.id
                              ? "border-amber-400 ring-1 ring-amber-300"
                              : "border-slate-200"
                          )}
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-1.5">
                              <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-[11px] font-bold text-blue-700">
                                v{rev.revisionNumber}
                              </span>
                              {idx === 0 && (
                                <Badge variant="success">Latest</Badge>
                              )}
                            </div>
                            <span className="flex items-center gap-1 text-[10px] text-slate-400">
                              <Clock className="h-2.5 w-2.5" />
                              {new Date(rev.createdAt).toLocaleString()}
                            </span>
                          </div>

                          <div className="font-semibold text-slate-800 truncate">
                            {rev.title}
                          </div>
                          {rev.changeSummary && (
                            <div className="text-[11px] text-slate-500">
                              {rev.changeSummary}
                            </div>
                          )}
                          <div className="text-[10px] text-slate-400">
                            Edited by {rev.editorName || "Agent"}
                          </div>

                          <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setPreviewRevision(
                                  previewRevision?.id === rev.id ? null : rev
                                )
                              }
                              className="h-6 px-2 text-[11px]"
                            >
                              <Eye className="h-3 w-3 mr-1" />
                              {previewRevision?.id === rev.id
                                ? "Hide Preview"
                                : "Preview"}
                            </Button>
                            {idx > 0 && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={isRestoringId === rev.id}
                                onClick={() => handleRestoreRevision(rev)}
                                className="h-6 px-2 text-[11px] text-blue-600 hover:bg-blue-50"
                              >
                                <RotateCcw className="h-3 w-3 mr-1" />
                                {isRestoringId === rev.id
                                  ? "Restoring..."
                                  : "Restore"}
                              </Button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {inspectorTab === "feedback" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-center">
                        <div className="flex items-center justify-center gap-1 text-emerald-700 font-bold text-base">
                          <ThumbsUp className="h-4 w-4" />
                          <span>{helpfulCount}</span>
                        </div>
                        <div className="text-[10px] font-semibold uppercase text-emerald-700 mt-0.5">
                          Helpful Votes
                        </div>
                      </div>
                      <div className="rounded-lg border border-red-200 bg-red-50/60 p-3 text-center">
                        <div className="flex items-center justify-center gap-1 text-red-700 font-bold text-base">
                          <ThumbsDown className="h-4 w-4" />
                          <span>{notHelpfulCount}</span>
                        </div>
                        <div className="text-[10px] font-semibold uppercase text-red-700 mt-0.5">
                          Not Helpful
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="font-bold text-slate-700">
                        Reader Comments
                      </div>
                      {feedbackList.filter((f) => f.comment).length === 0 ? (
                        <div className="rounded-lg border border-slate-200 bg-white p-4 text-center text-slate-400">
                          No written reader comments yet.
                        </div>
                      ) : (
                        feedbackList
                          .filter((f) => f.comment)
                          .map((fb) => (
                            <div
                              key={fb.id}
                              className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1"
                            >
                              <div className="flex items-center justify-between">
                                <Badge
                                  variant={fb.isHelpful ? "success" : "danger"}
                                >
                                  {fb.isHelpful ? "Helpful" : "Needs Improvement"}
                                </Badge>
                                <span className="text-[10px] text-slate-400">
                                  {new Date(fb.createdAt).toLocaleDateString()}
                                </span>
                              </div>
                              <p className="text-slate-700">{fb.comment}</p>
                            </div>
                          ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}

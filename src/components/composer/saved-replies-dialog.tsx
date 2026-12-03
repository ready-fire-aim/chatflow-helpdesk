"use client";

import * as React from "react";
import { Search, Sparkles, X, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  interpolateVariables,
  type InterpolationContext,
} from "@/lib/saved-replies/interpolator";

interface SavedReplyItem {
  id: string;
  name: string;
  subject?: string | null;
  bodyHtml: string;
  usageCount?: number;
}

interface SavedRepliesDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (interpolatedHtml: string) => void;
  mailboxId?: string;
  context: InterpolationContext;
}

export function SavedRepliesDialog({
  isOpen,
  onClose,
  onSelect,
  mailboxId,
  context,
}: SavedRepliesDialogProps) {
  const [replies, setReplies] = React.useState<SavedReplyItem[]>([]);
  const [search, setSearch] = React.useState("");
  const [selectedReply, setSelectedReply] = React.useState<SavedReplyItem | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);

  React.useEffect(() => {
    if (!isOpen) return;
    setIsLoading(true);
    fetch(`/api/saved-replies?mailboxId=${mailboxId || "all"}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.savedReplies) {
          setReplies(data.savedReplies);
          if (data.savedReplies.length > 0) {
            setSelectedReply(data.savedReplies[0]);
          }
        }
      })
      .catch(() => {})
      .finally(() => setIsLoading(false));
  }, [isOpen, mailboxId]);

  if (!isOpen) return null;

  const filtered = replies.filter(
    (r) =>
      r.name.toLowerCase().includes(search.toLowerCase()) ||
      r.bodyHtml.toLowerCase().includes(search.toLowerCase())
  );

  const previewHtml = selectedReply
    ? interpolateVariables(selectedReply.bodyHtml, context)
    : "";

  const handleApply = () => {
    if (!selectedReply) return;
    onSelect(previewHtml);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4">
      <div className="flex h-[480px] w-full max-w-2xl flex-col rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden animate-in fade-in zoom-in-95">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 bg-slate-50">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-blue-600" />
            <span className="text-sm font-bold text-slate-800">
              Insert Saved Reply
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search */}
        <div className="border-b border-slate-200 p-2.5 bg-white">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearchEvent(e.target.value)}
              placeholder="Search canned responses..."
              className="h-8 w-full rounded border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              autoFocus
            />
          </div>
        </div>

        {/* Content: 2 Columns (List | Preview) */}
        <div className="grid flex-1 grid-cols-2 divide-x divide-slate-200 overflow-hidden">
          {/* Left: Template list */}
          <div className="divide-y divide-slate-100 overflow-y-auto">
            {isLoading ? (
              <div className="p-8 text-center text-xs text-slate-400">
                Loading templates...
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No templates found.
              </div>
            ) : (
              filtered.map((item) => (
                <div
                  key={item.id}
                  onClick={() => setSelectedReply(item)}
                  className={`p-3 text-left transition-colors cursor-pointer ${
                    selectedReply?.id === item.id
                      ? "bg-blue-50/70 text-blue-900 border-l-2 border-blue-600"
                      : "hover:bg-slate-50 text-slate-700"
                  }`}
                >
                  <div className="text-xs font-semibold">{item.name}</div>
                  {item.subject && (
                    <div className="truncate text-[11px] text-slate-400">
                      Subject: {item.subject}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Right: Live Interpolated Preview */}
          <div className="flex flex-col overflow-hidden bg-slate-50/50 p-4">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Personalized Preview
            </div>
            <div className="flex-1 overflow-y-auto rounded border border-slate-200 bg-white p-3 text-xs text-slate-700 shadow-2xs">
              {previewHtml ? (
                <div
                  dangerouslySetInnerHTML={{ __html: previewHtml }}
                  className="prose prose-xs max-w-none"
                />
              ) : (
                <div className="text-slate-400 italic">Select a template</div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2.5 bg-white">
          <div className="text-[11px] text-slate-400">
            Variables like <code className="text-slate-600 font-mono">{"{%customer.first_name%}"}</code> are replaced automatically.
          </div>
          <div className="flex items-center gap-2">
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
              size="sm"
              onClick={handleApply}
              disabled={!selectedReply}
              className="h-8 bg-blue-600 hover:bg-blue-700 text-white text-xs"
            >
              <Check className="h-3.5 w-3.5 mr-1" />
              Insert into Composer
            </Button>
          </div>
        </div>
      </div>
    </div>
  );

  function setSearchEvent(val: string) {
    setSearch(val);
  }
}


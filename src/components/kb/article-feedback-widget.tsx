"use client";

import * as React from "react";
import { CheckCircle2, ThumbsDown, ThumbsUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ArticleFeedbackWidgetProps {
  tenantSlug: string;
  articleSlug: string;
  kbSlug?: string;
  initialHelpfulCount: number;
  initialNotHelpfulCount: number;
}

export function ArticleFeedbackWidget({
  tenantSlug,
  articleSlug,
  kbSlug,
  initialHelpfulCount,
  initialNotHelpfulCount,
}: ArticleFeedbackWidgetProps) {
  const [helpfulCount, setHelpfulCount] = React.useState(initialHelpfulCount);
  const [notHelpfulCount, setNotHelpfulCount] = React.useState(
    initialNotHelpfulCount
  );
  const [selectedVote, setSelectedVote] = React.useState<boolean | null>(null);
  const [comment, setComment] = React.useState("");
  const [showCommentForm, setShowCommentForm] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [submittedMessage, setSubmittedMessage] = React.useState(false);

  const getVisitorToken = () => {
    if (typeof window === "undefined") return "server";
    let token = window.localStorage.getItem("hs_kb_visitor_token");
    if (!token) {
      token = `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      window.localStorage.setItem("hs_kb_visitor_token", token);
    }
    return token;
  };

  const submitVote = async (isHelpful: boolean, extraComment?: string) => {
    setIsSubmitting(true);
    try {
      const res = await fetch(
        `/api/public/help/${encodeURIComponent(
          tenantSlug
        )}/articles/${encodeURIComponent(articleSlug)}/feedback`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            isHelpful,
            comment: extraComment,
            kb: kbSlug,
            visitorToken: getVisitorToken(),
          }),
        }
      );

      const data = await res.json();
      if (res.ok) {
        setSelectedVote(isHelpful);
        if (typeof data.helpfulCount === "number") {
          setHelpfulCount(data.helpfulCount);
        }
        if (typeof data.notHelpfulCount === "number") {
          setNotHelpfulCount(data.notHelpfulCount);
        }
        if (!isHelpful && !extraComment) {
          setShowCommentForm(true);
        } else {
          setShowCommentForm(false);
          setSubmittedMessage(true);
        }
      }
    } catch {} finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="text-sm font-bold text-slate-900">
            Was this article helpful?
          </div>
          <p className="text-xs text-slate-500">
            {helpfulCount} out of {helpfulCount + notHelpfulCount} readers found this helpful
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isSubmitting}
            onClick={() => submitVote(true)}
            className={cn(
              "gap-1.5",
              selectedVote === true &&
                "border-emerald-500 bg-emerald-50 text-emerald-800 font-semibold"
            )}
          >
            <ThumbsUp className="h-3.5 w-3.5 text-emerald-600" />
            <span>Yes ({helpfulCount})</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isSubmitting}
            onClick={() => submitVote(false)}
            className={cn(
              "gap-1.5",
              selectedVote === false &&
                "border-red-400 bg-red-50 text-red-800 font-semibold"
            )}
          >
            <ThumbsDown className="h-3.5 w-3.5 text-slate-500" />
            <span>No ({notHelpfulCount})</span>
          </Button>
        </div>
      </div>

      {showCommentForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitVote(false, comment.trim() || undefined);
          }}
          className="space-y-2 border-t border-slate-200 pt-3"
        >
          <label className="block text-xs font-semibold text-slate-700">
            How can we improve this article? (Optional)
          </label>
          <textarea
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Let our team know what was missing or unclear..."
            className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setShowCommentForm(false);
                setSubmittedMessage(true);
              }}
            >
              Skip
            </Button>
            <Button type="submit" size="sm" disabled={isSubmitting}>
              Send Feedback
            </Button>
          </div>
        </form>
      )}

      {submittedMessage && (
        <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          <span>Thank you for your feedback!</span>
        </div>
      )}
    </div>
  );
}

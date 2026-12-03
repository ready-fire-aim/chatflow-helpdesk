"use client";

import * as React from "react";
import { useParams, useSearchParams } from "next/navigation";
import { CheckCircle2, Heart, Loader2, MessageSquare, ShieldCheck, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

interface SurveyDetails {
  token: string;
  organizationId: string;
  respondedAt: string | null;
  conversationNumber: number;
  conversationSubject: string;
  mailboxName: string;
  agentName: string;
  agentImage?: string | null;
}

const RATING_OPTIONS = [
  { value: 5, emoji: "🤩", label: "Great", color: "hover:bg-emerald-50 hover:border-emerald-500 text-emerald-700" },
  { value: 4, emoji: "🙂", label: "Good", color: "hover:bg-blue-50 hover:border-blue-500 text-blue-700" },
  { value: 3, emoji: "😐", label: "Okay", color: "hover:bg-amber-50 hover:border-amber-500 text-amber-700" },
  { value: 2, emoji: "🙁", label: "Poor", color: "hover:bg-orange-50 hover:border-orange-500 text-orange-700" },
  { value: 1, emoji: "😡", label: "Terrible", color: "hover:bg-red-50 hover:border-red-500 text-red-700" },
];

export default function CsatPublicRatingPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const token = params?.token as string;
  const orgParam = searchParams.get("org") || "";
  const ratingParam = searchParams.get("rating");
  const parsedRating = ratingParam ? Number(ratingParam) : NaN;
  const initialRating =
    Number.isInteger(parsedRating) && parsedRating >= 1 && parsedRating <= 5
      ? parsedRating
      : null;

  const [isLoading, setIsLoading] = React.useState(true);
  const [survey, setSurvey] = React.useState<SurveyDetails | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const [selectedRating, setSelectedRating] = React.useState<number | null>(
    initialRating
  );

  React.useEffect(() => {
    if (initialRating !== null && selectedRating === null) {
      setSelectedRating(initialRating);
    }
  }, [initialRating, selectedRating]);
  const [comment, setComment] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [isSubmitted, setIsSubmitted] = React.useState(false);

  React.useEffect(() => {
    if (!token) return;
    setIsLoading(true);
    fetch(`/api/csat/survey?token=${encodeURIComponent(token)}${orgParam ? `&org=${encodeURIComponent(orgParam)}` : ""}`)
      .then((res) => {
        if (!res.ok) throw new Error("Survey link is invalid or expired.");
        return res.json();
      })
      .then((data) => {
        if (data?.survey) {
          setSurvey(data.survey);
          if (data.survey.respondedAt) {
            setIsSubmitted(true);
          }
        } else {
          setErrorMsg("Survey not found.");
        }
      })
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load survey.");
      })
      .finally(() => {
        setIsLoading(false);
      });
  }, [token, orgParam]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRating || !token) return;

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/csat/survey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          organizationId: survey?.organizationId || orgParam,
          rating: selectedRating,
          comment: comment.trim() || null,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to submit rating.");
      }

      setIsSubmitted(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error submitting feedback.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full flex-col items-center justify-center bg-slate-50 p-4 sm:p-6">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-12 space-y-3">
            <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
            <p className="text-xs text-slate-500 font-medium">Loading survey details…</p>
          </div>
        ) : errorMsg && !survey ? (
          <div className="text-center py-8 space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600">
              <MessageSquare className="h-6 w-6" />
            </div>
            <h1 className="text-base font-bold text-slate-900">Survey Link Expired or Invalid</h1>
            <p className="text-xs text-slate-500">{errorMsg}</p>
          </div>
        ) : isSubmitted ? (
          <div className="text-center py-8 space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">Thank You for Your Feedback!</h1>
              <p className="mt-1 text-xs text-slate-500">
                Your rating helps our team constantly improve our support quality.
              </p>
            </div>
            {survey && (
              <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3 text-left text-xs space-y-1">
                <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  Conversation Reference
                </div>
                <div className="font-semibold text-slate-800">
                  #{survey.conversationNumber} · {survey.conversationSubject}
                </div>
                <div className="text-[11px] text-slate-500">
                  Supported by {survey.agentName} ({survey.mailboxName})
                </div>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Header info */}
            <div className="text-center space-y-1">
              <div className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                <Sparkles className="h-3 w-3" /> Customer Feedback
              </div>
              <h1 className="text-lg font-bold text-slate-900 pt-1">
                How did we do?
              </h1>
              <p className="text-xs text-slate-500">
                Please take a moment to rate the support you received from{" "}
                <span className="font-semibold text-slate-800">{survey?.agentName}</span>.
              </p>
            </div>

            {/* Conversation snapshot badge */}
            {survey && (
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs space-y-0.5">
                <span className="text-[10px] font-semibold uppercase text-slate-400">
                  Ticket #{survey.conversationNumber}
                </span>
                <p className="font-semibold text-slate-800 line-clamp-1">
                  {survey.conversationSubject}
                </p>
              </div>
            )}

            {/* 5-Point Rating Buttons */}
            <div>
              <label className="block text-center text-xs font-semibold text-slate-700 mb-3">
                Select your rating:
              </label>
              <div className="grid grid-cols-5 gap-2">
                {RATING_OPTIONS.map((opt) => {
                  const isSelected = selectedRating === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setSelectedRating(opt.value)}
                      className={`flex flex-col items-center justify-center rounded-xl border p-3 text-center transition-all cursor-pointer ${
                        isSelected
                          ? "border-blue-600 bg-blue-50/80 shadow-xs ring-2 ring-blue-600"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <span className="text-2xl sm:text-3xl select-none">{opt.emoji}</span>
                      <span className={`mt-1.5 text-[11px] font-bold ${isSelected ? "text-blue-700" : "text-slate-600"}`}>
                        {opt.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional Comment Section (revealed once rating is selected) */}
            {selectedRating && (
              <div className="space-y-2 animate-in fade-in duration-200">
                <label className="block text-xs font-semibold text-slate-700">
                  Any additional comments or suggestions? (Optional)
                </label>
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  rows={3}
                  placeholder="Tell us what went well or what we can improve..."
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
            )}

            {errorMsg && (
              <div className="rounded-lg bg-red-50 p-3 text-xs text-red-700 border border-red-200">
                {errorMsg}
              </div>
            )}

            {/* Submit Button */}
            <Button
              type="submit"
              disabled={!selectedRating || isSubmitting}
              className="w-full py-2.5 text-xs font-semibold"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
                  Submitting Feedback…
                </>
              ) : (
                "Submit Rating"
              )}
            </Button>
          </form>
        )}

        <div className="mt-6 border-t border-slate-100 pt-3 text-center text-[11px] text-slate-400 flex items-center justify-center gap-1">
          <ShieldCheck className="h-3 w-3 text-slate-400" />
          <span>Powered by HelpDesk Pro Customer Service</span>
        </div>
      </div>
    </div>
  );
}


"use client";

import * as React from "react";
import { AlertTriangle, Eye, ShieldAlert, RefreshCw, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";

interface TrafficCopBannerProps {
  viewers: Array<{ userId: string; name: string; isTyping?: boolean }>;
  currentUserId?: string;
  hasCollisionReply?: boolean;
  collisionAgentName?: string;
  onRefreshThread?: () => void;
  lastMessageIsInternalNote?: boolean;
  mode: "reply" | "note";
}

export function TrafficCopBanner({
  viewers,
  currentUserId,
  hasCollisionReply,
  collisionAgentName,
  onRefreshThread,
  lastMessageIsInternalNote,
  mode,
}: TrafficCopBannerProps) {
  // Filter out current user from viewers
  const otherViewers = viewers.filter((v) => v.userId !== currentUserId);

  return (
    <div className="space-y-2">
      {/* 1. Collision Alert (Coworker just sent a reply) */}
      {hasCollisionReply && (
        <div className="flex items-center justify-between rounded-md border border-red-300 bg-red-50 p-3 text-xs text-red-800 shadow-2xs animate-pulse">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-red-600" />
            <span>
              <strong>Traffic Cop Alert:</strong>{" "}
              {collisionAgentName || "Another agent"} just replied to this
              conversation! Please review their reply to prevent duplicate or
              conflicting answers.
            </span>
          </div>
          {onRefreshThread && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onRefreshThread}
              className="h-7 border-red-300 bg-white text-red-700 hover:bg-red-100 text-xs shrink-0"
            >
              <RefreshCw className="h-3 w-3 mr-1" />
              Review Reply
            </Button>
          )}
        </div>
      )}

      {/* 2. Last message was Internal Note warning (when replying to customer) */}
      {mode === "reply" && lastMessageIsInternalNote && (
        <div className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
          <span>
            <strong>Attention:</strong> The most recent update was an{" "}
            <strong>Internal Note</strong>. You are currently drafting a reply that
            will be emailed directly to the customer.
          </span>
        </div>
      )}

      {/* 3. Live Coworker Presence (Who is viewing or typing) */}
      {otherViewers.length > 0 && (
        <div className="flex items-center gap-2 rounded-md border border-blue-200 bg-blue-50/60 px-3 py-1.5 text-xs text-blue-700">
          <Eye className="h-3.5 w-3.5 text-blue-500 shrink-0" />
          <div className="flex items-center gap-1.5">
            <span>Coworkers viewing:</span>
            {otherViewers.map((viewer) => (
              <span
                key={viewer.userId}
                className="inline-flex items-center gap-1 rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-semibold text-blue-800"
              >
                {viewer.name}
                {viewer.isTyping && (
                  <span className="text-[10px] italic text-blue-600 animate-pulse">
                    (typing...)
                  </span>
                )}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}


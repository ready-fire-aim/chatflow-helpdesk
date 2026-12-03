"use client";

import React from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Clock, PauseCircle } from "lucide-react";

export interface SlaBadgeProps {
  status?: "on_track" | "at_risk" | "breached" | "paused" | "met" | string | null;
  remainingMinutes?: number | null;
  dueAt?: string | Date | null;
  targetType?: string | null;
  size?: "xs" | "sm" | "md";
  className?: string;
}

function formatMinutes(mins: number): string {
  if (mins <= 0) return "0m";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remainingMins = mins % 60;
  if (hours < 24) {
    return remainingMins > 0 ? `${hours}h ${remainingMins}m` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  return remainingHours > 0 ? `${days}d ${remainingHours}h` : `${days}d`;
}

export function SlaBadge({
  status,
  remainingMinutes,
  dueAt,
  targetType,
  size = "sm",
  className = "",
}: SlaBadgeProps) {
  if (!status) return null;

  const targetLabel =
    targetType === "first_response"
      ? "First Reply"
      : targetType === "next_response"
      ? "Next Reply"
      : targetType === "resolution"
      ? "Resolution"
      : "SLA";

  const sizeClasses =
    size === "xs"
      ? "text-[10px] px-1.5 py-0.5 gap-1"
      : size === "md"
      ? "text-xs px-2.5 py-1 gap-1.5 font-medium"
      : "text-[11px] px-2 py-0.5 gap-1 font-medium";

  if (status === "paused") {
    return (
      <span
        title="SLA paused while waiting for customer response (Pending)"
        className={`inline-flex items-center rounded-full bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700 ${sizeClasses} ${className}`}
      >
        <PauseCircle className="w-3 h-3 text-slate-500" />
        <span>Paused</span>
      </span>
    );
  }

  if (status === "met") {
    return (
      <span
        title="SLA goal achieved on time"
        className={`inline-flex items-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 ${sizeClasses} ${className}`}
      >
        <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
        <span>SLA Met</span>
      </span>
    );
  }

  if (status === "breached") {
    const overdueMins = remainingMinutes !== null && remainingMinutes !== undefined && remainingMinutes < 0
      ? Math.abs(remainingMinutes)
      : null;

    return (
      <span
        title={dueAt ? `Breached at ${new Date(dueAt).toLocaleString()}` : "SLA target deadline breached"}
        className={`inline-flex items-center rounded-full bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300 border border-red-300 dark:border-red-800 animate-pulse ${sizeClasses} ${className}`}
      >
        <AlertTriangle className="w-3 h-3 text-red-600 dark:text-red-400" />
        <span>
          {overdueMins ? `Breached (${formatMinutes(overdueMins)} ago)` : "SLA Breached"}
        </span>
      </span>
    );
  }

  if (status === "at_risk") {
    return (
      <span
        title={dueAt ? `Due by ${new Date(dueAt).toLocaleTimeString()}` : "Approaching deadline (Over 75% elapsed)"}
        className={`inline-flex items-center rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700 ${sizeClasses} ${className}`}
      >
        <AlertCircle className="w-3 h-3 text-amber-600 dark:text-amber-400" />
        <span>
          {remainingMinutes !== null && remainingMinutes !== undefined
            ? `${formatMinutes(remainingMinutes)} left`
            : "At Risk"}
        </span>
      </span>
    );
  }

  // on_track
  return (
    <span
      title={dueAt ? `Due by ${new Date(dueAt).toLocaleTimeString()} (${targetLabel})` : "SLA target on track"}
      className={`inline-flex items-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/60 ${sizeClasses} ${className}`}
    >
      <Clock className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
      <span>
        {remainingMinutes !== null && remainingMinutes !== undefined
          ? formatMinutes(remainingMinutes)
          : "On Track"}
      </span>
    </span>
  );
}


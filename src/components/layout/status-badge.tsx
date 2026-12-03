import { cn } from "@/lib/utils";
import {
  CONVERSATION_PRIORITIES,
  CONVERSATION_STATUSES,
  SLA_STATUSES,
  type ConversationPriority,
  type ConversationStatus,
  type SlaStatus,
} from "@/lib/constants";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flag,
  Lock,
  ShieldAlert,
  Timer,
} from "lucide-react";

/**
 * FreeScout & Help Scout style conversation status badge
 */
export function ConversationStatusBadge({
  status,
  className,
}: {
  status: ConversationStatus;
  className?: string;
}) {
  const config = {
    [CONVERSATION_STATUSES.OPEN]: {
      label: "Active",
      icon: Flag,
      classes: "bg-emerald-50 text-emerald-700 border-emerald-200",
      dotClass: "bg-emerald-500",
    },
    [CONVERSATION_STATUSES.PENDING]: {
      label: "Pending",
      icon: Clock,
      classes: "bg-amber-50 text-amber-800 border-amber-200",
      dotClass: "bg-amber-500",
    },
    [CONVERSATION_STATUSES.CLOSED]: {
      label: "Closed",
      icon: Lock,
      classes: "bg-slate-100 text-slate-600 border-slate-200",
      dotClass: "bg-slate-400",
    },
    [CONVERSATION_STATUSES.SPAM]: {
      label: "Spam",
      icon: ShieldAlert,
      classes: "bg-red-50 text-red-700 border-red-200",
      dotClass: "bg-red-500",
    },
  }[status];

  const Icon = config.icon;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium",
        config.classes,
        className
      )}
    >
      <Icon className="h-3 w-3 shrink-0" />
      {config.label}
    </span>
  );
}

/**
 * Live SLA Countdown Status Pill (On Track / At Risk / Breached / Met)
 */
export function SlaBadge({
  status,
  label,
  className,
}: {
  status: SlaStatus;
  label: string;
  className?: string;
}) {
  const styles = {
    [SLA_STATUSES.ON_TRACK]: {
      icon: Timer,
      classes: "bg-emerald-50/80 text-emerald-700 border-emerald-200",
    },
    [SLA_STATUSES.AT_RISK]: {
      icon: AlertTriangle,
      classes: "bg-amber-50 text-amber-800 border-amber-300 font-semibold",
    },
    [SLA_STATUSES.BREACHED]: {
      icon: AlertTriangle,
      classes: "bg-red-50 text-red-700 border-red-300 font-semibold",
    },
    [SLA_STATUSES.MET]: {
      icon: CheckCircle2,
      classes: "bg-slate-100 text-slate-600 border-slate-200",
    },
  }[status];

  const Icon = styles.icon;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px]",
        styles.classes,
        className
      )}
    >
      <Icon className="h-2.5 w-2.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: ConversationPriority }) {
  const map = {
    [CONVERSATION_PRIORITIES.LOW]: {
      label: "Low",
      classes: "text-slate-500 bg-slate-100 border-slate-200",
    },
    [CONVERSATION_PRIORITIES.NORMAL]: {
      label: "Normal",
      classes: "text-blue-700 bg-blue-50 border-blue-200",
    },
    [CONVERSATION_PRIORITIES.HIGH]: {
      label: "High",
      classes: "text-amber-800 bg-amber-50 border-amber-200",
    },
    [CONVERSATION_PRIORITIES.URGENT]: {
      label: "Urgent",
      classes: "text-red-700 bg-red-50 border-red-200 font-semibold",
    },
  }[priority];

  return (
    <span
      className={cn(
        "inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium",
        map.classes
      )}
    >
      {map.label}
    </span>
  );
}


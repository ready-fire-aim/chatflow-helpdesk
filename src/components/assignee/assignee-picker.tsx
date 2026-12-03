"use client";

import * as React from "react";
import { Check, UserCheck, UserMinus, UserPlus } from "lucide-react";
import { cn, getInitials } from "@/lib/utils";

export interface AssignableAgent {
  userId: string;
  name: string;
  email: string;
  image?: string | null;
  roleName?: string;
}

interface AssigneePickerProps {
  agents: AssignableAgent[];
  currentUserId?: string | null;
  selectedUserId?: string | null;
  onSelect: (userId: string | null) => void;
  onClose: () => void;
}

export function AssigneePicker({
  agents,
  currentUserId,
  selectedUserId,
  onSelect,
  onClose,
}: AssigneePickerProps) {
  const [filter, setFilter] = React.useState("");
  const containerRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        onClose();
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [onClose]);

  const filtered = React.useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return agents;
    return agents.filter(
      (a) =>
        a.name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q)
    );
  }, [agents, filter]);

  return (
    <div
      ref={containerRef}
      className="absolute left-0 mt-1.5 w-64 rounded-lg border border-slate-200 bg-white p-1.5 text-xs shadow-xl z-40"
    >
      <div className="p-1">
        <input
          type="text"
          autoFocus
          placeholder="Search team member..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="h-7 w-full rounded border border-slate-200 bg-slate-50 px-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
        />
      </div>

      <div className="my-1 border-t border-slate-100" />

      {/* Quick Shortcuts: Assign to me / Unassign */}
      <div className="space-y-0.5">
        {currentUserId && (
          <button
            type="button"
            onClick={() => {
              onSelect(currentUserId);
              onClose();
            }}
            className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left font-medium text-blue-700 hover:bg-blue-50 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <UserPlus className="h-3.5 w-3.5 text-blue-600" />
              <span>Assign to me</span>
            </span>
            {selectedUserId === currentUserId && (
              <Check className="h-3.5 w-3.5 text-blue-600" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            onSelect(null);
            onClose();
          }}
          className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-slate-600 hover:bg-slate-100 cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <UserMinus className="h-3.5 w-3.5 text-slate-400" />
            <span>Unassigned</span>
          </span>
          {!selectedUserId && <Check className="h-3.5 w-3.5 text-blue-600" />}
        </button>
      </div>

      <div className="my-1 border-t border-slate-100" />

      <div className="max-h-52 overflow-y-auto space-y-0.5">
        {filtered.length === 0 ? (
          <div className="px-2 py-3 text-center text-[11px] text-slate-400">
            No matching agents found
          </div>
        ) : (
          filtered.map((agent) => {
            const isSelected = selectedUserId === agent.userId;
            return (
              <button
                key={agent.userId}
                type="button"
                onClick={() => {
                  onSelect(agent.userId);
                  onClose();
                }}
                className={cn(
                  "flex w-full items-center justify-between rounded px-2 py-1.5 text-left transition-colors cursor-pointer",
                  isSelected ? "bg-emerald-50/80" : "hover:bg-slate-100"
                )}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-800 text-[10px] font-bold text-white overflow-hidden">
                    {agent.image ? (
                      <img
                        src={agent.image}
                        alt={agent.name}
                        className="h-6 w-6 rounded-full object-cover"
                      />
                    ) : (
                      getInitials(agent.name)
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-slate-800">
                      {agent.name}
                    </div>
                    <div className="truncate text-[10px] text-slate-400">
                      {agent.email}
                    </div>
                  </div>
                </div>
                {isSelected ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <UserCheck className="h-3 w-3 shrink-0 text-slate-300" />
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

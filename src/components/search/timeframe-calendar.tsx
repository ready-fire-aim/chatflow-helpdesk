"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { cn } from "@/lib/utils";

export type TimeframeOperator = "after:" | "before:" | "between:" | "on:";

interface TimeframeCalendarProps {
  operator: TimeframeOperator;
  onSelectDate: (formattedValue: string) => void;
  onClose: () => void;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function TimeframeCalendar({
  operator,
  onSelectDate,
  onClose,
}: TimeframeCalendarProps) {
  const today = React.useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const [viewYear, setViewYear] = React.useState(today.getFullYear());
  const [viewMonth, setViewMonth] = React.useState(today.getMonth());
  const [startDate, setStartDate] = React.useState<Date | null>(null);
  const [hoverDate, setHoverDate] = React.useState<Date | null>(null);
  const containerRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    setStartDate(null);
    setHoverDate(null);
  }, [operator]);

  React.useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        onClose();
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [onClose]);

  const calendarDays = React.useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const startDayOfWeek = firstOfMonth.getDay();
    const gridStart = new Date(viewYear, viewMonth, 1 - startDayOfWeek);

    const days: Array<{ date: Date; inCurrentMonth: boolean }> = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(
        gridStart.getFullYear(),
        gridStart.getMonth(),
        gridStart.getDate() + i
      );
      days.push({
        date: d,
        inCurrentMonth: d.getMonth() === viewMonth,
      });
    }
    return days;
  }, [viewYear, viewMonth]);

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleDayClick = (d: Date) => {
    if (operator !== "between:") {
      onSelectDate(toIsoDate(d));
      return;
    }

    if (!startDate) {
      setStartDate(d);
    } else {
      const first = startDate <= d ? startDate : d;
      const second = startDate <= d ? d : startDate;
      onSelectDate(`${toIsoDate(first)}..${toIsoDate(second)}`);
    }
  };

  const promptText =
    operator === "between:"
      ? startDate
        ? `Select an end date (from ${toIsoDate(startDate)})`
        : "Select a start date"
      : operator === "after:"
      ? "Select a start date (after)"
      : operator === "before:"
      ? "Select an end date (before)"
      : "Select a specific date";

  return (
    <div
      ref={containerRef}
      className="absolute left-0 top-full z-50 mt-1.5 w-80 rounded-lg border border-slate-200 bg-white p-4 shadow-xl select-none"
    >
      <div className="mb-3 text-center text-xs font-medium text-slate-400">
        {promptText}
      </div>

      {/* Month & Year Navigation */}
      <div className="mb-3 flex items-center justify-between px-1">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setViewYear((y) => y - 1)}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            title="Previous Year"
          >
            <ChevronsLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={prevMonth}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            title="Previous Month"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
        </div>

        <span className="text-xs font-bold text-slate-800">
          {MONTH_NAMES[viewMonth]} {viewYear}
        </span>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={nextMonth}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            title="Next Month"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewYear((y) => y + 1)}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            title="Next Year"
          >
            <ChevronsRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Weekday Headers */}
      <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-medium text-slate-400">
        {WEEKDAYS.map((wd) => (
          <div key={wd} className="py-1">
            {wd}
          </div>
        ))}
      </div>

      {/* 6-Row Day Grid */}
      <div className="grid grid-cols-7 gap-y-0.5 text-center text-xs">
        {calendarDays.map(({ date, inCurrentMonth }) => {
          const iso = toIsoDate(date);
          const isToday = iso === toIsoDate(today);
          const isStart = startDate && iso === toIsoDate(startDate);

          let inRange = false;
          if (operator === "between:" && startDate && hoverDate) {
            const minD = startDate <= hoverDate ? startDate : hoverDate;
            const maxD = startDate <= hoverDate ? hoverDate : startDate;
            inRange = date >= minD && date <= maxD;
          }

          return (
            <button
              key={iso}
              type="button"
              onClick={() => handleDayClick(date)}
              onMouseEnter={() => {
                if (operator === "between:" && startDate) {
                  setHoverDate(date);
                }
              }}
              className={cn(
                "mx-auto flex h-8 w-8 items-center justify-center rounded-md text-xs transition-colors cursor-pointer",
                isStart
                  ? "bg-blue-600 font-bold text-white"
                  : inRange
                  ? "bg-blue-50 font-medium text-blue-700"
                  : isToday
                  ? "font-bold text-slate-900 ring-1 ring-blue-300 hover:bg-blue-50"
                  : inCurrentMonth
                  ? "font-medium text-slate-800 hover:bg-slate-100"
                  : "text-slate-400 hover:bg-slate-100"
              )}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}

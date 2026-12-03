import { addMinutes, format } from "date-fns";

export interface BusinessInterval {
  dayOfWeek: number; // 0 = Sunday, 1 = Monday, ... 6 = Saturday
  startTime: string; // "HH:mm" e.g., "09:00"
  endTime: string; // "HH:mm" e.g., "17:00"
  isWorkingDay: boolean;
}

export interface BusinessHoliday {
  holidayDate: string; // "YYYY-MM-DD"
  isRecurringAnnually: boolean;
}

export interface SlaTrackingState {
  status: "on_track" | "at_risk" | "breached" | "paused" | "met";
  activeTarget: "first_response" | "next_response" | "resolution" | null;
  dueAt: Date | null;
  remainingMinutes: number;
  percentElapsed: number;
  isBreached: boolean;
}

/**
 * Calculates a future due date by stepping through active business hours intervals
 * and skipping weekends/holidays. If is24x7 is true, simply adds targetMinutes.
 */
export function calculateTargetDueDate(
  startTime: Date,
  targetMinutes: number,
  intervals: BusinessInterval[],
  holidays: BusinessHoliday[] = [],
  timezone = "UTC",
  is24x7 = false
): Date {
  if (is24x7 || !intervals || intervals.length === 0 || targetMinutes <= 0) {
    return addMinutes(startTime, Math.max(1, targetMinutes));
  }

  // Pre-index working intervals by dayOfWeek
  const intervalMap = new Map<number, { startMins: number; endMins: number }>();
  for (const interval of intervals) {
    if (interval.isWorkingDay) {
      const [sH, sM] = interval.startTime.split(":").map(Number);
      const [eH, eM] = interval.endTime.split(":").map(Number);
      const startMins = (sH || 0) * 60 + (sM || 0);
      const endMins = (eH || 0) * 60 + (eM || 0);
      if (endMins > startMins) {
        intervalMap.set(interval.dayOfWeek, { startMins, endMins });
      }
    }
  }

  // If no valid intervals defined, fallback to 24/7 calendar
  if (intervalMap.size === 0) {
    return addMinutes(startTime, targetMinutes);
  }

  // Index holidays
  const exactHolidays = new Set<string>();
  const recurringHolidays = new Set<string>();
  for (const h of holidays) {
    if (h.isRecurringAnnually) {
      recurringHolidays.add(h.holidayDate.slice(5)); // "MM-DD"
    } else {
      exactHolidays.add(h.holidayDate); // "YYYY-MM-DD"
    }
  }

  let current = new Date(startTime.getTime());
  let minutesLeft = targetMinutes;
  const maxIterations = 60 * 24 * 60; // Safety guard: max 60 calendar days
  let iterations = 0;

  while (minutesLeft > 0 && iterations < maxIterations) {
    iterations++;

    const dateStr = format(current, "yyyy-MM-dd");
    const monthDayStr = dateStr.slice(5);

    // Check holiday
    if (exactHolidays.has(dateStr) || recurringHolidays.has(monthDayStr)) {
      // Skip remainder of this holiday day to next day 00:00
      current.setHours(24, 0, 0, 0);
      continue;
    }

    const dayOfWeek = current.getDay();
    const interval = intervalMap.get(dayOfWeek);

    if (!interval) {
      // Non-working day (e.g. weekend): advance to next day 00:00
      current.setHours(24, 0, 0, 0);
      continue;
    }

    const currentMinuteOfDay = current.getHours() * 60 + current.getMinutes();

    if (currentMinuteOfDay < interval.startMins) {
      // Before start of working day: fast-forward to start of working window
      current.setHours(
        Math.floor(interval.startMins / 60),
        interval.startMins % 60,
        0,
        0
      );
      continue;
    }

    if (currentMinuteOfDay >= interval.endMins) {
      // Past end of working day: advance to next day 00:00
      current.setHours(24, 0, 0, 0);
      continue;
    }

    // Currently inside open working window
    const availableMinutesInWindow = interval.endMins - currentMinuteOfDay;

    if (minutesLeft <= availableMinutesInWindow) {
      // Completed within current window!
      current = new Date(current.getTime() + minutesLeft * 60 * 1000);
      minutesLeft = 0;
      break;
    } else {
      // Consume whole remaining working window for today
      minutesLeft -= availableMinutesInWindow;
      current.setHours(24, 0, 0, 0);
    }
  }

  return current;
}

/**
 * Evaluates current SLA status, elapsed percentage, and remaining time.
 */
export function calculateSlaStatus(
  tracking: {
    status?: string | null;
    firstResponseDueAt?: Date | null;
    firstResponseMetAt?: Date | null;
    firstResponseBreached?: boolean | null;
    nextResponseDueAt?: Date | null;
    nextResponseBreached?: boolean | null;
    resolutionDueAt?: Date | null;
    resolutionMetAt?: Date | null;
    resolutionBreached?: boolean | null;
    pausedAt?: Date | null;
    createdAt?: Date | null;
  },
  now: Date = new Date(),
  atRiskThresholdPercent = 75
): SlaTrackingState {
  // If resolution is already met, SLA is fully satisfied
  if (tracking.resolutionMetAt) {
    return {
      status: "met",
      activeTarget: null,
      dueAt: null,
      remainingMinutes: 0,
      percentElapsed: 100,
      isBreached: Boolean(
        tracking.firstResponseBreached ||
          tracking.nextResponseBreached ||
          tracking.resolutionBreached
      ),
    };
  }

  // Active target evaluation in order:
  // 1. First Response (if not met)
  // 2. Next Response (if active due date set)
  // 3. Resolution
  let activeTarget: "first_response" | "next_response" | "resolution" | null = null;
  let dueAt: Date | null = null;
  let isBreached = false;

  if (tracking.firstResponseDueAt && !tracking.firstResponseMetAt) {
    activeTarget = "first_response";
    dueAt = tracking.firstResponseDueAt;
    isBreached = Boolean(tracking.firstResponseBreached);
  } else if (tracking.nextResponseDueAt) {
    activeTarget = "next_response";
    dueAt = tracking.nextResponseDueAt;
    isBreached = Boolean(tracking.nextResponseBreached);
  } else if (tracking.resolutionDueAt && !tracking.resolutionMetAt) {
    activeTarget = "resolution";
    dueAt = tracking.resolutionDueAt;
    isBreached = Boolean(tracking.resolutionBreached);
  }

  if (!dueAt) {
    return {
      status: "on_track",
      activeTarget: null,
      dueAt: null,
      remainingMinutes: 0,
      percentElapsed: 0,
      isBreached: false,
    };
  }

  // Check if paused (e.g. ticket is in Pending status waiting on customer)
  if (tracking.pausedAt) {
    const remainingMs = dueAt.getTime() - tracking.pausedAt.getTime();
    const remainingMinutes = Math.max(0, Math.round(remainingMs / (60 * 1000)));
    return {
      status: "paused",
      activeTarget,
      dueAt,
      remainingMinutes,
      percentElapsed: 0,
      isBreached,
    };
  }

  const baseStartTime = tracking.createdAt || new Date(dueAt.getTime() - 240 * 60 * 1000);
  const totalWindowMs = Math.max(1000, dueAt.getTime() - baseStartTime.getTime());
  const elapsedMs = now.getTime() - baseStartTime.getTime();
  const percentElapsed = Math.min(200, Math.max(0, Math.round((elapsedMs / totalWindowMs) * 100)));

  const remainingMs = dueAt.getTime() - now.getTime();
  const remainingMinutes = Math.round(remainingMs / (60 * 1000));

  if (now.getTime() > dueAt.getTime() || isBreached) {
    return {
      status: "breached",
      activeTarget,
      dueAt,
      remainingMinutes,
      percentElapsed: Math.max(100, percentElapsed),
      isBreached: true,
    };
  }

  if (percentElapsed >= atRiskThresholdPercent) {
    return {
      status: "at_risk",
      activeTarget,
      dueAt,
      remainingMinutes,
      percentElapsed,
      isBreached: false,
    };
  }

  return {
    status: "on_track",
    activeTarget,
    dueAt,
    remainingMinutes,
    percentElapsed,
    isBreached: false,
  };
}

/**
 * Handles pause / resume on status transitions (e.g. into or out of Pending).
 */
export function handleStatusChangePauseResume(
  tracking: {
    pausedAt?: Date | null;
    accumulatedPauseSeconds?: number | null;
    firstResponseDueAt?: Date | null;
    nextResponseDueAt?: Date | null;
    resolutionDueAt?: Date | null;
  },
  newStatus: string,
  now: Date = new Date()
): {
  pausedAt: Date | null;
  accumulatedPauseSeconds: number;
  firstResponseDueAt: Date | null;
  nextResponseDueAt: Date | null;
  resolutionDueAt: Date | null;
} {
  const isEnteringPending = newStatus === "pending";
  const wasPaused = Boolean(tracking.pausedAt);

  let pausedAt = tracking.pausedAt || null;
  let accumulatedPauseSeconds = tracking.accumulatedPauseSeconds || 0;
  let firstResponseDueAt = tracking.firstResponseDueAt || null;
  let nextResponseDueAt = tracking.nextResponseDueAt || null;
  let resolutionDueAt = tracking.resolutionDueAt || null;

  if (isEnteringPending && !wasPaused) {
    // Enter pause
    pausedAt = now;
  } else if (!isEnteringPending && wasPaused && tracking.pausedAt) {
    // Exit pause: calculate paused seconds and push due dates forward
    const pauseDeltaSeconds = Math.max(
      0,
      Math.floor((now.getTime() - tracking.pausedAt.getTime()) / 1000)
    );
    accumulatedPauseSeconds += pauseDeltaSeconds;

    const pauseDeltaMs = pauseDeltaSeconds * 1000;
    if (firstResponseDueAt) {
      firstResponseDueAt = new Date(firstResponseDueAt.getTime() + pauseDeltaMs);
    }
    if (nextResponseDueAt) {
      nextResponseDueAt = new Date(nextResponseDueAt.getTime() + pauseDeltaMs);
    }
    if (resolutionDueAt) {
      resolutionDueAt = new Date(resolutionDueAt.getTime() + pauseDeltaMs);
    }

    pausedAt = null;
  }

  return {
    pausedAt,
    accumulatedPauseSeconds,
    firstResponseDueAt,
    nextResponseDueAt,
    resolutionDueAt,
  };
}


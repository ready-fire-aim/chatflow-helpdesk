"use client";

import * as React from "react";

export interface ViewerPresence {
  userId: string;
  name: string;
  email: string;
  role: string;
  status: "viewing" | "typing_reply" | "typing_note";
  lastSeenAt: number;
}

export interface RealtimeEvent {
  eventType?: string;
  organizationId?: string;
  conversationId?: string;
  mailboxId?: string;
  status?: string;
  timestamp?: number | string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

type EventSubscriber = (event: RealtimeEvent) => void;
type StateSubscriber = (connected: boolean) => void;

const subscribers = new Set<EventSubscriber>();
const stateSubscribers = new Set<StateSubscriber>();
const seenEventIds = new Set<string>();

let pollTimer: ReturnType<typeof setInterval> | null = null;
let lastCursor = Date.now();
let sharedConnected = false;
let inFlight = false;

function notifyConnectionState(connected: boolean) {
  sharedConnected = connected;
  for (const listener of stateSubscribers) {
    try {
      listener(connected);
    } catch {
      // ignore
    }
  }
}

function dispatchEvent(event: RealtimeEvent) {
  for (const listener of subscribers) {
    try {
      listener(event);
    } catch {
      // ignore
    }
  }
}

async function pollOnce() {
  if (typeof window === "undefined" || subscribers.size === 0 || inFlight) {
    return;
  }
  if (document.visibilityState === "hidden") {
    return;
  }
  inFlight = true;
  try {
    const res = await fetch(`/api/realtime/stream?since=${lastCursor}`, {
      cache: "no-store",
    });
    if (!res.ok) {
      notifyConnectionState(false);
      return;
    }
    const data = (await res.json()) as {
      events?: Array<RealtimeEvent & { id?: string }>;
      nextCursor?: number;
    };
    notifyConnectionState(true);
    if (typeof data.nextCursor === "number" && data.nextCursor > lastCursor) {
      lastCursor = data.nextCursor;
    }
    if (Array.isArray(data.events)) {
      for (const evt of data.events) {
        if (evt.id) {
          if (seenEventIds.has(evt.id)) continue;
          seenEventIds.add(evt.id);
          if (seenEventIds.size > 500) {
            const first = seenEventIds.values().next().value;
            if (first) seenEventIds.delete(first);
          }
        }
        dispatchEvent(evt);
      }
    }
  } catch {
    notifyConnectionState(false);
  } finally {
    inFlight = false;
  }
}

function ensurePolling() {
  if (typeof window === "undefined" || subscribers.size === 0) return;
  if (pollTimer) return;
  lastCursor = Date.now();
  void pollOnce();
  pollTimer = setInterval(() => {
    void pollOnce();
  }, 6000);
}

function stopPollingIfIdle() {
  if (subscribers.size === 0 && pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
    notifyConnectionState(false);
  }
}

export function useRealtimeStream(onEvent?: (event: RealtimeEvent) => void) {
  const [isConnected, setIsConnected] = React.useState(sharedConnected);
  const onEventRef = React.useRef(onEvent);
  onEventRef.current = onEvent;

  React.useEffect(() => {
    const eventListener: EventSubscriber = (evt) => {
      if (onEventRef.current) onEventRef.current(evt);
    };
    const stateListener: StateSubscriber = (isConn) => setIsConnected(isConn);

    subscribers.add(eventListener);
    stateSubscribers.add(stateListener);
    setIsConnected(sharedConnected);
    ensurePolling();

    return () => {
      subscribers.delete(eventListener);
      stateSubscribers.delete(stateListener);
      stopPollingIfIdle();
    };
  }, []);

  return { isConnected };
}

export function useRealtimeEvents(onEvent: (event: RealtimeEvent) => void) {
  const { isConnected } = useRealtimeStream(onEvent);
  return { connected: isConnected };
}

export function useConversationPresence(conversationId: string | null) {
  const [viewers, setViewers] = React.useState<ViewerPresence[]>([]);

  React.useEffect(() => {
    if (!conversationId) {
      setViewers([]);
      return;
    }

    const sendHeartbeat = (
      status: "viewing" | "typing_reply" | "typing_note" = "viewing"
    ) => {
      fetch("/api/realtime/presence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, status }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.viewers) setViewers(data.viewers);
        })
        .catch(() => { });
    };

    sendHeartbeat("viewing");
    const interval = setInterval(() => sendHeartbeat("viewing"), 20000);

    return () => {
      clearInterval(interval);
      fetch("/api/realtime/presence", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId }),
      }).catch(() => { });
    };
  }, [conversationId]);

  useRealtimeStream((event) => {
    if (
      event.eventType === "presence.updated" &&
      event.conversationId === conversationId &&
      event.data?.viewers
    ) {
      setViewers(event.data.viewers as ViewerPresence[]);
    }
  });

  const reportTyping = React.useCallback(
    (status: "typing_reply" | "typing_note") => {
      if (!conversationId) return;
      fetch("/api/realtime/presence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, status }),
      }).catch(() => { });
    },
    [conversationId]
  );

  const isOtherAgentReplying = React.useMemo(() => {
    return viewers.some(
      (v) => v.status === "typing_reply" || v.status === "typing_note"
    );
  }, [viewers]);

  return {
    viewers,
    reportTyping,
    isOtherAgentReplying,
  };
}

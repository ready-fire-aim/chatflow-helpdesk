export interface AgentPresence {
  userId: string;
  name: string;
  email: string;
  role?: string;
  status: "viewing" | "typing_reply" | "typing_note";
  updatedAt: number;
}

// Map: organizationId -> conversationId -> Map(userId, AgentPresence)
const presenceRegistry = new Map<string, Map<string, Map<string, AgentPresence>>>();

const PRESENCE_TTL_MS = 25000; // 25 seconds heartbeat timeout

function getOrgMap(organizationId: string) {
  let orgMap = presenceRegistry.get(organizationId);
  if (!orgMap) {
    orgMap = new Map();
    presenceRegistry.set(organizationId, orgMap);
  }
  return orgMap;
}

export function recordAgentPresence(
  organizationId: string,
  conversationId: string,
  presence: Omit<AgentPresence, "updatedAt">
): AgentPresence[] {
  const orgMap = getOrgMap(organizationId);
  let convMap = orgMap.get(conversationId);
  if (!convMap) {
    convMap = new Map();
    orgMap.set(conversationId, convMap);
  }

  convMap.set(presence.userId, {
    ...presence,
    updatedAt: Date.now(),
  });

  return getActiveConversationViewers(organizationId, conversationId);
}

export function removeAgentPresence(
  organizationId: string,
  conversationId: string,
  userId: string
): AgentPresence[] {
  const orgMap = presenceRegistry.get(organizationId);
  if (!orgMap) return [];
  const convMap = orgMap.get(conversationId);
  if (!convMap) return [];

  convMap.delete(userId);
  if (convMap.size === 0) {
    orgMap.delete(conversationId);
  }

  return getActiveConversationViewers(organizationId, conversationId);
}

export function getActiveConversationViewers(
  organizationId: string,
  conversationId: string
): AgentPresence[] {
  const orgMap = presenceRegistry.get(organizationId);
  if (!orgMap) return [];
  const convMap = orgMap.get(conversationId);
  if (!convMap) return [];

  const now = Date.now();
  const active: AgentPresence[] = [];

  for (const [userId, pres] of convMap.entries()) {
    if (now - pres.updatedAt > PRESENCE_TTL_MS) {
      convMap.delete(userId);
    } else {
      active.push(pres);
    }
  }

  if (convMap.size === 0) {
    orgMap.delete(conversationId);
  }

  return active;
}


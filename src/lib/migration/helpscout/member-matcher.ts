import { and, eq, isNull, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  organizationInvitations,
  organizationMemberships,
  users,
} from "@/db/schema";
import { helpScoutFetch, sleep } from "./client";

export interface HelpScoutWorkspaceUser {
  id: number;
  name: string;
  email: string;
  role: string;
  timezone: string;
  photoUrl: string | null;
  type: string;
}

export interface LocalOrgMember {
  userId: string;
  name: string;
  email: string;
}

export type MemberMatchStatus = "matched" | "pending_invite" | "unmatched";

export interface OrgMemberEmailLookup {
  membersByEmail: Map<string, LocalOrgMember>;
  pendingInviteEmails: Set<string>;
}

/**
 * Returns a rolling ISO timestamp formatted strictly without milliseconds
 * (`yyyy-MM-dd'T'HH:mm:ss'Z'`), as required by Help Scout's `modifiedSince` filter.
 */
export function getRolling7DaysCutoffIso(): string {
  return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");
}

/**
 * Loads existing (non-deactivated) organization members and pending invite emails
 * from the public schema so Help Scout users can be linked by email without creating accounts.
 */
export async function loadOrgMemberEmailLookup(
  organizationId: string
): Promise<OrgMemberEmailLookup> {
  const [memberRows, pendingRows] = await Promise.all([
    db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          ne(organizationMemberships.status, "deactivated")
        )
      ),
    db
      .select({ email: organizationInvitations.email })
      .from(organizationInvitations)
      .where(
        and(
          eq(organizationInvitations.organizationId, organizationId),
          isNull(organizationInvitations.acceptedAt)
        )
      ),
  ]);

  const membersByEmail = new Map<string, LocalOrgMember>();
  for (const m of memberRows) {
    const normalized = m.email?.trim().toLowerCase();
    if (normalized) {
      membersByEmail.set(normalized, {
        userId: m.userId,
        name: m.name,
        email: m.email,
      });
    }
  }

  const pendingInviteEmails = new Set<string>();
  for (const inv of pendingRows) {
    const normalized = inv.email?.trim().toLowerCase();
    if (normalized && !membersByEmail.has(normalized)) {
      pendingInviteEmails.add(normalized);
    }
  }

  return { membersByEmail, pendingInviteEmails };
}

/**
 * Fetches Help Scout workspace users with pagination and safe rate-limit pacing.
 */
export async function fetchHelpScoutUsers(
  token: string,
  maxPages = 10
): Promise<HelpScoutWorkspaceUser[]> {
  const usersList: HelpScoutWorkspaceUser[] = [];
  const mapUser = (u: any): HelpScoutWorkspaceUser => ({
    id: u.id,
    name: `${u.firstName || ""} ${u.lastName || ""}`.trim() || u.email,
    email: u.email || "",
    role: u.role || "user",
    timezone: u.timezone || "",
    photoUrl: u.photoUrl || null,
    type: u.type || "user",
  });

  const page1 = await helpScoutFetch<any>("/users?page=1", token).catch(() => ({}));
  for (const u of page1._embedded?.users || []) {
    usersList.push(mapUser(u));
  }

  const totalPages = Math.min(page1.page?.totalPages || 1, maxPages);
  for (let p = 2; p <= totalPages; p++) {
    await sleep(100);
    const next = await helpScoutFetch<any>(`/users?page=${p}`, token).catch(() => ({}));
    for (const u of next._embedded?.users || []) {
      usersList.push(mapUser(u));
    }
  }

  return usersList;
}

export interface HelpScoutUserMatcher {
  hsUserIdToLocal: Map<number, LocalOrgMember>;
  matchedMembersCount: number;
  unmatchedEmails: string[];
  resolveLocalUserId: (params: {
    hsUserId?: number | null;
    email?: string | null;
  }) => string | null;
  rewriteNoteMentionsSilently: (html: string) => {
    bodyHtml: string;
    mentionedUserIds: string[];
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Builds email-based user attribution and silent `@mention` HTML rewriter
 * using only teammates manually added to the organization.
 */
export function buildHelpScoutUserMatcher(
  lookup: OrgMemberEmailLookup,
  hsUsers: HelpScoutWorkspaceUser[]
): HelpScoutUserMatcher {
  const hsUserIdToLocal = new Map<number, LocalOrgMember>();
  const mentionTargets = new Map<string, LocalOrgMember>();
  const unmatchedEmailSet = new Set<string>();

  for (const hsUser of hsUsers) {
    const normEmail = hsUser.email.trim().toLowerCase();
    const localMember = normEmail ? lookup.membersByEmail.get(normEmail) : undefined;
    if (localMember) {
      if (hsUser.id) {
        hsUserIdToLocal.set(hsUser.id, localMember);
      }
      const hsNameKey = hsUser.name.trim().toLowerCase();
      if (hsNameKey) mentionTargets.set(hsNameKey, localMember);
      const localNameKey = localMember.name.trim().toLowerCase();
      if (localNameKey) mentionTargets.set(localNameKey, localMember);
    } else if (normEmail) {
      unmatchedEmailSet.add(normEmail);
    }
  }

  // Also include local org members even if they weren't returned in Help Scout's first user pages
  for (const localMember of lookup.membersByEmail.values()) {
    const localNameKey = localMember.name.trim().toLowerCase();
    if (localNameKey && !mentionTargets.has(localNameKey)) {
      mentionTargets.set(localNameKey, localMember);
    }
  }

  // Sort longest names first so "@Alex Rivera" matches before "@Alex"
  const sortedNames = Array.from(mentionTargets.keys())
    .filter((name) => name.length >= 2)
    .sort((a, b) => b.length - a.length);

  const mentionPattern =
    sortedNames.length > 0
      ? new RegExp(
          `(^|[^A-Za-z0-9._%+-])@(${sortedNames.map(escapeRegExp).join("|")})(?=$|[\\s<.,;:!?)\\]'"])`,
          "gi"
        )
      : null;

  const resolveLocalUserId = (params: {
    hsUserId?: number | null;
    email?: string | null;
  }): string | null => {
    if (params.hsUserId && hsUserIdToLocal.has(params.hsUserId)) {
      return hsUserIdToLocal.get(params.hsUserId)!.userId;
    }
    const normEmail = params.email?.trim().toLowerCase();
    if (normEmail && lookup.membersByEmail.has(normEmail)) {
      return lookup.membersByEmail.get(normEmail)!.userId;
    }
    return null;
  };

  const rewriteNoteMentionsSilently = (
    html: string
  ): { bodyHtml: string; mentionedUserIds: string[] } => {
    if (!html || !mentionPattern) {
      return { bodyHtml: html || "", mentionedUserIds: [] };
    }

    const mentionedIds = new Set<string>();

    // First unwrap Help Scout mention wrapper spans/links like <span class="...mention...">@Name</span>
    const normalizedHtml = html.replace(
      /<(span|a)\b[^>]*(?:mention|data-mention)[^>]*>\s*(@[^<]+?)\s*<\/\1>/gi,
      "$2"
    );

    // Only rewrite text segments outside HTML tags so href/src attributes stay intact
    const segments = normalizedHtml.split(/(<[^>]+>)/g);
    let insideAnchor = false;

    const rewritten = segments
      .map((seg) => {
        if (!seg) return seg;
        if (seg.startsWith("<") && seg.endsWith(">")) {
          if (/^<a[\s>]/i.test(seg)) insideAnchor = true;
          else if (/^<\/a>/i.test(seg)) insideAnchor = false;
          return seg;
        }
        if (insideAnchor) return seg;

        return seg.replace(mentionPattern, (full, prefix: string, rawName: string) => {
          const matched = mentionTargets.get(rawName.trim().toLowerCase());
          if (!matched) return full;
          mentionedIds.add(matched.userId);
          return `${prefix}<a href="#mention:${matched.userId}">@${escapeHtml(matched.name)}</a>`;
        });
      })
      .join("");

    return {
      bodyHtml: rewritten,
      mentionedUserIds: Array.from(mentionedIds),
    };
  };

  return {
    hsUserIdToLocal,
    matchedMembersCount: hsUserIdToLocal.size,
    unmatchedEmails: Array.from(unmatchedEmailSet),
    resolveLocalUserId,
    rewriteNoteMentionsSilently,
  };
}

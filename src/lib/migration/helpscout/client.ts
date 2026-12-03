/**
 * Help Scout Mailbox API v2 Client
 * Handles OAuth 2.0 Client Credentials token exchange, request pacing, and rate limit compliance.
 */

export interface HelpScoutAuthResult {
  accessToken: string;
  expiresIn: number;
}

export interface HelpScoutMailbox {
  id: number;
  name: string;
  email: string;
  slug?: string;
}

export interface HelpScoutUser {
  id: number;
  name: string;
  email: string;
  timezone: string;
  role: string;
}

export interface HelpScoutStatusBreakdown {
  active: number;
  closed: number;
  spam: number;
}

export interface HelpScoutVerificationResult {
  user: HelpScoutUser;
  mailboxes: HelpScoutMailbox[];
  counts: {
    last7Days: number;
    allTime: number;
    last7DaysBreakdown?: HelpScoutStatusBreakdown;
    allTimeBreakdown?: HelpScoutStatusBreakdown;
  };
}

export async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Exchange App ID and App Secret for an OAuth 2.0 Bearer access token.
 */
export async function getHelpScoutAccessToken(
  appId: string,
  appSecret: string
): Promise<string> {
  const tokenRes = await fetch("https://api.helpscout.net/v2/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: appId.trim(),
      client_secret: appSecret.trim(),
    }),
  });

  if (!tokenRes.ok) {
    const errorText = await tokenRes.text();
    throw new Error(
      `Help Scout OAuth authentication failed (${tokenRes.status}): ${errorText}`
    );
  }
  const data = await tokenRes.json();
  return data.access_token as string;
}

/**
 * Executes an authenticated request to Help Scout API with automatic 429 retry backoff.
 */
export async function helpScoutFetch<T = any>(
  path: string,
  token: string,
  options: RequestInit = {}
): Promise<T> {
  const url = path.startsWith("http") ? path : `https://api.helpscout.net/v2${path}`;
  let attempts = 0;
  const maxAttempts = 3;

  while (attempts < maxAttempts) {
    attempts++;
    const res = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(options.headers || {}),
      },
    });

    if (res.status === 429) {
      const retryAfterHeader = res.headers.get("Retry-After");
      const retrySeconds = retryAfterHeader ? parseInt(retryAfterHeader, 10) : 5;
      console.warn(
        `[HelpScout Client] Hit rate limit (429). Retrying after ${retrySeconds}s...`
      );
      await sleep(retrySeconds * 1000 + 500);
      continue;
    }
    if (!res.ok) {
      const errorText = await res.text();
      throw new Error(`Help Scout API error (${res.status} on ${path}): ${errorText}`);
    }

    // Help Scout returns 204 No Content for some deletes/updates
    if (res.status === 204) {
      return {} as T;
    }
    return (await res.json()) as T;
  }

  throw new Error(`Help Scout API failed after ${maxAttempts} attempts due to rate limiting.`);
}

/**
 * Fetch authenticated user profile & mailboxes.
 */
export async function verifyHelpScoutCredentials(
  appId: string,
  appSecret: string
): Promise<HelpScoutVerificationResult> {
  const token = await getHelpScoutAccessToken(appId, appSecret);

  // 1. User profile
  const meData = await helpScoutFetch<any>("/users/me", token);
  const user: HelpScoutUser = {
    id: meData.id,
    name: `${meData.firstName || ""} ${meData.lastName || ""}`.trim() || meData.email,
    email: meData.email,
    timezone: meData.timezone || "Asia/Karachi",
    role: meData.role || "user",
  };

  // 2. Mailboxes
  const mbData = await helpScoutFetch<any>("/mailboxes", token);
  const mailboxes: HelpScoutMailbox[] = (mbData._embedded?.mailboxes || []).map(
    (m: any) => ({
      id: m.id,
      name: m.name,
      email: m.email,
      slug: m.slug,
    })
  );

  // 3. Rolling Last 7 Days count (Help Scout requires yyyy-MM-dd'T'HH:mm:ss'Z' with no milliseconds)
  const sevenDaysCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");
  const [allRecent, allHistorical] = await Promise.all([
    helpScoutFetch<any>(
      `/conversations?status=all&modifiedSince=${encodeURIComponent(sevenDaysCutoff)}&pageSize=1`,
      token
    ),
    helpScoutFetch<any>("/conversations?status=all&pageSize=1", token),
  ]);

  const [activeRecent, closedRecent, spamRecent, activeAll, closedAll, spamAll] =
    await Promise.all([
      helpScoutFetch<any>(
        `/conversations?status=active&modifiedSince=${encodeURIComponent(sevenDaysCutoff)}&pageSize=1`,
        token
      ).catch(() => ({ page: { totalElements: 0 } })),
      helpScoutFetch<any>(
        `/conversations?status=closed&modifiedSince=${encodeURIComponent(sevenDaysCutoff)}&pageSize=1`,
        token
      ).catch(() => ({ page: { totalElements: 0 } })),
      helpScoutFetch<any>(
        `/conversations?status=spam&modifiedSince=${encodeURIComponent(sevenDaysCutoff)}&pageSize=1`,
        token
      ).catch(() => ({ page: { totalElements: 0 } })),
      helpScoutFetch<any>("/conversations?status=active&pageSize=1", token).catch(
        () => ({ page: { totalElements: 0 } })
      ),
      helpScoutFetch<any>("/conversations?status=closed&pageSize=1", token).catch(
        () => ({ page: { totalElements: 0 } })
      ),
      helpScoutFetch<any>("/conversations?status=spam&pageSize=1", token).catch(
        () => ({ page: { totalElements: 0 } })
      ),
    ]);

  return {
    user,
    mailboxes,
    counts: {
      last7Days: allRecent.page?.totalElements ?? 0,
      allTime: allHistorical.page?.totalElements ?? 0,
      last7DaysBreakdown: {
        active: activeRecent.page?.totalElements ?? 0,
        closed: closedRecent.page?.totalElements ?? 0,
        spam: spamRecent.page?.totalElements ?? 0,
      },
      allTimeBreakdown: {
        active: activeAll.page?.totalElements ?? 0,
        closed: closedAll.page?.totalElements ?? 0,
        spam: spamAll.page?.totalElements ?? 0,
      },
    },
  };
}

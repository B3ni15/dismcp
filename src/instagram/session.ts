/** Shared helpers for the unofficial Instagram web session (cookies + headers). */
import type { UpstreamAccount } from "../oauth/upstream";

export const INSTAGRAM_ORIGIN = "https://www.instagram.com";
export const INSTAGRAM_MOBILE_ORIGIN = "https://i.instagram.com";
export const INSTAGRAM_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const INSTAGRAM_ANDROID_UA =
  "Instagram 219.0.0.12.117 Android (33/13; 420dpi; 1080x2400; samsung; SM-S911B; dm3q; qcom; en_US; 346031040)";
export const INSTAGRAM_WEB_APP_ID = "936619743392459";
export const INSTAGRAM_ANDROID_APP_ID = "567067343352427";
export const INSTAGRAM_ASBD_ID = "129477";

export interface InstagramSession {
  v?: 1;
  cookies: Record<string, string>;
  csrfToken?: string;
  deviceId?: string;
  rolloutHash?: string;
  username?: string;
  userId?: string;
  displayName?: string;
  avatar?: string;
}

export interface InstagramAccountInfo extends UpstreamAccount {
  userId: string;
  username: string;
}

export function parseCookies(input: string): Record<string, string> {
  const jar: Record<string, string> = {};
  for (const raw of input.split(";")) {
    const part = raw.trim();
    if (!part) continue;
    const index = part.indexOf("=");
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name && value) jar[name] = value;
  }
  return jar;
}

export function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

export function setCookieHeaders(headers: Headers): string[] {
  const withGetter = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetter.getSetCookie === "function") {
    const list = withGetter.getSetCookie();
    if (list.length > 0) return list;
  }
  const raw = headers.get("set-cookie");
  if (!raw) return [];
  return raw.split(/,(?=\s*[A-Za-z0-9_\-]+=)/);
}

export function absorbSetCookies(headers: Headers, jar: Record<string, string>): void {
  for (const entry of setCookieHeaders(headers)) {
    const first = entry.split(";", 1)[0] ?? "";
    const index = first.indexOf("=");
    if (index <= 0) continue;
    const name = first.slice(0, index).trim();
    const value = first.slice(index + 1).trim();
    if (!name) continue;
    if (value === "") delete jar[name];
    else jar[name] = value;
  }
}

/**
 * Extracts the Cookie request header from a "Copy as cURL" command or a raw header line.
 * HttpOnly cookies (like sessionid) cannot be read by page JavaScript, so DevTools cURL copying is the reliable route.
 */
export function extractCookieHeader(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const patterns = [
    /(?:^|\s)(?:-H|--header)\s+(['"])\s*cookie\s*:\s*([\s\S]*?)\1/i,
    /(?:^|\s)(?:-b|--cookie)\s+(['"])([\s\S]*?)\1/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[2]?.trim()) return match[2].trim();
  }
  const line = /(?:^|\n)\s*cookie\s*:\s*([^\r\n]+)/i.exec(text);
  if (line?.[1]?.trim()) return line[1].trim();
  return null;
}

/** Accepts the sealed session JSON, a pasted cookie header, or a DevTools "Copy as cURL" command. */
export function parseSession(credential: string): InstagramSession {
  const trimmed = credential.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<InstagramSession>;
      if (parsed && typeof parsed === "object" && parsed.cookies && typeof parsed.cookies === "object") {
        const cookies: Record<string, string> = {};
        for (const [key, value] of Object.entries(parsed.cookies)) {
          if (typeof value === "string" && value) cookies[key] = value;
        }
        return {
          v: 1,
          cookies,
          csrfToken: typeof parsed.csrfToken === "string" ? parsed.csrfToken : cookies.csrftoken,
          deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : undefined,
          rolloutHash: typeof parsed.rolloutHash === "string" ? parsed.rolloutHash : undefined,
          username: typeof parsed.username === "string" ? parsed.username : undefined,
          userId: typeof parsed.userId === "string" ? parsed.userId : undefined,
          displayName: typeof parsed.displayName === "string" ? parsed.displayName : undefined,
          avatar: typeof parsed.avatar === "string" ? parsed.avatar : undefined,
        };
      }
    } catch {
      // fall through to cookie header parsing
    }
  }
  const cookieText = extractCookieHeader(trimmed) ?? trimmed;
  const cookies = parseCookies(cookieText);
  return {
    v: 1,
    cookies,
    csrfToken: cookies.csrftoken,
  };
}

export function serializeSession(session: InstagramSession): string {
  return JSON.stringify({ v: 1, ...session });
}

export function hasLoginCookie(session: InstagramSession): boolean {
  return Boolean(session.cookies.sessionid);
}

export function accountFromSession(session: InstagramSession): InstagramAccountInfo {
  const username = session.username ?? "";
  return {
    name: session.displayName || session.username || "Instagram user",
    detail: username ? `@${username}` : "",
    avatar: session.avatar || null,
    userId: session.userId ?? session.cookies.ds_user_id ?? "",
    username,
  };
}

export function instagramPageHeaders(cookies?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": INSTAGRAM_UA,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
  };
  if (cookies && Object.keys(cookies).length > 0) headers.Cookie = cookieHeader(cookies);
  return headers;
}

export function instagramApiHeaders(
  cookies: Record<string, string>,
  options: { csrfToken?: string; mobile?: boolean; referer?: string; xhr?: boolean } = {},
): Record<string, string> {
  const mobile = Boolean(options.mobile);
  const csrf = options.csrfToken || cookies.csrftoken || "";
  const headers: Record<string, string> = {
    "User-Agent": mobile ? INSTAGRAM_ANDROID_UA : INSTAGRAM_UA,
    Accept: "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "X-IG-App-ID": mobile ? INSTAGRAM_ANDROID_APP_ID : INSTAGRAM_WEB_APP_ID,
    "X-ASBD-ID": INSTAGRAM_ASBD_ID,
    "X-IG-WWW-Claim": "0",
    Origin: INSTAGRAM_ORIGIN,
    Referer: options.referer ?? `${INSTAGRAM_ORIGIN}/`,
  };
  if (options.xhr !== false) headers["X-Requested-With"] = "XMLHttpRequest";
  if (csrf) headers["X-CSRFToken"] = csrf;
  if (cookies.mid) headers["X-Mid"] = cookies.mid;
  if (Object.keys(cookies).length > 0) headers.Cookie = cookieHeader(cookies);
  if (mobile) {
    headers["X-IG-Capabilities"] = "3brTvw==";
    headers["X-IG-Connection-Type"] = "WIFI";
  }
  return headers;
}

export type InstagramAccountProbe =
  | { status: "ok"; account: InstagramAccountInfo }
  | { status: "invalid" }
  | { status: "unavailable" };

interface CurrentUserBody {
  status?: string;
  message?: string;
  require_login?: boolean;
  authenticated?: boolean;
  user?: {
    pk?: string | number;
    pk_id?: string;
    id?: string | number;
    username?: string;
    full_name?: string;
    profile_pic_url?: string;
    profile_pic_url_hd?: string;
  };
}

/**
 * Checks the session against Instagram. "invalid" means Instagram rejected the session (the user is signed out);
 * "unavailable" means Instagram could not be reached, rate-limited us, or failed temporarily, so the session is kept.
 */
export async function probeAccountInfo(
  cookies: Record<string, string>,
  fetchImpl: typeof fetch,
  csrfToken?: string,
): Promise<InstagramAccountProbe> {
  try {
    const response = await fetchImpl(`${INSTAGRAM_ORIGIN}/api/v1/accounts/current_user/?edit=true`, {
      headers: instagramApiHeaders(cookies, { csrfToken, xhr: false }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 429 || response.status >= 500 || response.status === 404 || response.status === 405) {
      await response.body?.cancel().catch(() => {});
      return { status: "unavailable" };
    }
    let body: CurrentUserBody | null = null;
    let text = "";
    try {
      text = await response.text();
      body = text ? (JSON.parse(text) as CurrentUserBody) : null;
    } catch {
      body = null;
    }
    if (response.status === 401 || response.status === 403) return { status: "invalid" };
    if (!response.ok) {
      if (body?.message && /wait a few minutes|please wait|rate limit|too many/i.test(body.message)) {
        return { status: "unavailable" };
      }
      if (body?.require_login === false && !body.message) return { status: "unavailable" };
      if (body && (body.require_login || body.authenticated === false || body.status === "fail")) {
        return { status: "invalid" };
      }
      return body ? { status: "invalid" } : { status: "unavailable" };
    }
    if (!body) return { status: "unavailable" };
    if (body.status === "fail" || body.require_login || body.authenticated === false) return { status: "invalid" };
    const user = body.user;
    if (!user || typeof user !== "object" || Array.isArray(user)) return { status: "invalid" };
    const userId = String(user.pk_id ?? user.pk ?? user.id ?? cookies.ds_user_id ?? "");
    const username = typeof user.username === "string" ? user.username : "";
    if (!userId && !username) return { status: "invalid" };
    return {
      status: "ok",
      account: {
        userId,
        username,
        name: user.full_name || username || "Instagram user",
        detail: username ? `@${username}` : "",
        avatar: user.profile_pic_url_hd || user.profile_pic_url || null,
      },
    };
  } catch {
    return { status: "unavailable" };
  }
}

export async function fetchAccountInfo(
  cookies: Record<string, string>,
  fetchImpl: typeof fetch,
  csrfToken?: string,
): Promise<InstagramAccountInfo | null> {
  const probe = await probeAccountInfo(cookies, fetchImpl, csrfToken);
  return probe.status === "ok" ? probe.account : null;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function randomUuid(): string {
  return crypto.randomUUID();
}

/** Shared helpers for the unofficial TikTok web session (cookies + device hints). */
import type { UpstreamAccount } from "../oauth/upstream";

export const TIKTOK_ORIGIN = "https://www.tiktok.com";
export const TIKTOK_IM_ORIGIN = "https://im-api-sg.tiktok.com";
export const TIKTOK_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const TIKTOK_BROWSER_VERSION = TIKTOK_UA.split("Mozilla/")[1] ?? TIKTOK_UA;
export const TIKTOK_SEC_CH_UA = '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"';

export interface TiktokTicketGuard {
  privateKey: string;
  publicKey: string;
  tsSign: string;
  ticket: string;
}

export interface TiktokSession {
  v?: 1;
  cookies: Record<string, string>;
  /** Web device id (wid) of the session. */
  deviceId?: string;
  region?: string;
  odinId?: string;
  csrfToken?: string;
  abTest?: string;
  verifyFp?: string;
  username?: string;
  userId?: string;
  displayName?: string;
  avatar?: string;
  secUid?: string;
  ticketGuard?: TiktokTicketGuard;
  /** Region-specific direct-message API origin from the page's `api-domains` config. */
  imApi?: string;
}

export interface TiktokAccountInfo extends UpstreamAccount {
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

/** Reads the region-specific IM API origin from TikTok's `api-domains` script. */
export function parseImApi(html: string): string | null {
  const match = /<script[^>]+id=["']api-domains["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!match?.[1]) return null;
  try {
    const config = JSON.parse(match[1]) as { imApi?: unknown };
    if (typeof config.imApi !== "string") return null;
    const url = new URL(config.imApi);
    if (
      url.protocol !== "https:" ||
      (url.hostname !== "tiktok.com" && !url.hostname.endsWith(".tiktok.com"))
    ) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export function setCookieHeaders(headers: Headers): string[] {
  const withGetter = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetter.getSetCookie === "function") {
    const list = withGetter.getSetCookie();
    if (list.length > 0) return list;
  }
  const raw = headers.get("set-cookie");
  if (!raw) return [];
  // Split only when no Expires comma is present or as a best effort fallback.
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
export function parseSession(credential: string): TiktokSession {
  const trimmed = credential.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<TiktokSession>;
      if (parsed && typeof parsed === "object" && parsed.cookies && typeof parsed.cookies === "object") {
        const cookies: Record<string, string> = {};
        for (const [key, value] of Object.entries(parsed.cookies)) {
          if (typeof value === "string" && value) cookies[key] = value;
        }
        return {
          v: 1,
          cookies,
          deviceId: typeof parsed.deviceId === "string" ? parsed.deviceId : undefined,
          region: typeof parsed.region === "string" ? parsed.region : undefined,
          odinId: typeof parsed.odinId === "string" ? parsed.odinId : undefined,
          csrfToken: typeof parsed.csrfToken === "string" ? parsed.csrfToken : cookies.tt_csrf_token,
          abTest: typeof parsed.abTest === "string" ? parsed.abTest : undefined,
          verifyFp: typeof parsed.verifyFp === "string" ? parsed.verifyFp : undefined,
          username: typeof parsed.username === "string" ? parsed.username : undefined,
          userId: typeof parsed.userId === "string" ? parsed.userId : undefined,
          displayName: typeof parsed.displayName === "string" ? parsed.displayName : undefined,
          avatar: typeof parsed.avatar === "string" ? parsed.avatar : undefined,
          secUid: typeof parsed.secUid === "string" ? parsed.secUid : undefined,
          ticketGuard:
            parsed.ticketGuard && typeof parsed.ticketGuard === "object"
              ? parsed.ticketGuard
              : undefined,
          imApi: typeof parsed.imApi === "string" ? parsed.imApi : undefined,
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
    csrfToken: cookies.tt_csrf_token,
  };
}

export function serializeSession(session: TiktokSession): string {
  return JSON.stringify({ v: 1, ...session });
}

export function hasLoginCookie(session: TiktokSession): boolean {
  return Boolean(session.cookies.sessionid || session.cookies.sid_tt || session.cookies.sessionid_ss);
}

export function randomDeviceId(): string {
  let id = "7";
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  for (const byte of bytes) id += String(byte % 10);
  return id;
}

export function randomVerifyFp(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const part = (length: number) => {
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    let out = "";
    for (const byte of bytes) out += alphabet[byte % alphabet.length]!;
    return out;
  };
  return `verify_${part(8)}_${part(8)}_${part(4)}_${part(4)}_${part(4)}_${part(11)}`;
}

export function toBase64Url(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(value: string): string | null {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function accountFromSession(session: TiktokSession): TiktokAccountInfo {
  const username = session.username ?? "";
  return {
    name: session.displayName || session.username || "TikTok user",
    detail: username ? `@${username}` : "",
    avatar: session.avatar || null,
    userId: session.userId ?? "",
    username,
  };
}

export type TiktokAccountProbe =
  | { status: "ok"; account: TiktokAccountInfo }
  | { status: "invalid" }
  | { status: "unavailable" };

/**
 * Checks the session with TikTok. "invalid" means TikTok rejected the session (the user is signed out);
 * "unavailable" means TikTok could not be reached or failed temporarily, so the session must be kept.
 */
export async function probeAccountInfo(
  cookies: Record<string, string>,
  fetchImpl: typeof fetch,
  userAgent = TIKTOK_UA,
): Promise<TiktokAccountProbe> {
  try {
    const response = await fetchImpl(`${TIKTOK_ORIGIN}/passport/web/account/info/?aid=1459`, {
      headers: {
        "User-Agent": userAgent,
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: `${TIKTOK_ORIGIN}/`,
        Cookie: cookieHeader(cookies),
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 429 || response.status >= 500) {
      await response.body?.cancel().catch(() => {});
      return { status: "unavailable" };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { status: "invalid" };
    }
    let body: {
      message?: string;
      data?: {
        user_id_str?: string;
        user_id?: string | number;
        username?: string;
        screen_name?: string;
        avatar_url?: string;
      };
    };
    try {
      body = (await response.json()) as typeof body;
    } catch {
      return { status: "unavailable" };
    }
    if (body.message !== "success" || !body.data) return { status: "invalid" };
    const data = body.data;
    const userId = data.user_id_str ?? (data.user_id !== undefined ? String(data.user_id) : "");
    const username = data.username ?? "";
    if (!userId && !username) return { status: "invalid" };
    return {
      status: "ok",
      account: {
        userId,
        username,
        name: data.screen_name || username || "TikTok user",
        detail: username ? `@${username}` : "",
        avatar: data.avatar_url || null,
      },
    };
  } catch {
    return { status: "unavailable" };
  }
}

export async function fetchAccountInfo(
  cookies: Record<string, string>,
  fetchImpl: typeof fetch,
  userAgent = TIKTOK_UA,
): Promise<TiktokAccountInfo | null> {
  const probe = await probeAccountInfo(cookies, fetchImpl, userAgent);
  return probe.status === "ok" ? probe.account : null;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

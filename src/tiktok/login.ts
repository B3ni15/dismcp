import type { Env } from "../env";
import type { QrCheck, Upstream, UpstreamAccount, UpstreamResult } from "../oauth/upstream";
import { signRequest } from "./sign";
import {
  TIKTOK_ORIGIN,
  TIKTOK_SEC_CH_UA,
  TIKTOK_UA,
  absorbSetCookies,
  accountFromSession,
  cookieHeader,
  fetchAccountInfo,
  fromBase64Url,
  hasLoginCookie,
  parseCookies,
  parseSession,
  randomDeviceId,
  randomVerifyFp,
  serializeSession,
  toBase64Url,
  type TiktokAccountInfo,
  type TiktokSession,
} from "./session";

const LOGIN_PAGE = `${TIKTOK_ORIGIN}/login/qrcode`;
const QR_API = "https://web-sg.tiktok.com/passport/web/check_qrconnect/";
const TIMEOUT_MS = 15_000;
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const LOGIN_SCM_VERSION = "1.0.0.417";
const LOGIN_TICKET_GUARD_PUBLIC_KEY =
  "BMfZl+/keYLdE+lGmdH2V5xBmDxCWi6+lFeuJstXEoPl4z3HmiUGTI6FHz+FeeI6t3ECvg+mzHxgnYTCpeg6uFU=";

interface AppContext {
  wid?: string;
  region?: string;
  odinId?: string;
  csrfToken?: string;
  abTest?: string;
}

interface QrState {
  ticket: string;
  qrToken: string;
  cookies: Record<string, string>;
  deviceId: string;
  verifyFp: string;
  region: string;
  odinId?: string;
  csrfToken: string;
  abTest?: string;
  expireAt: number;
}

function parseAppContext(html: string): AppContext {
  const match =
    /<script[^>]+id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!match?.[1]) return {};
  try {
    const parsed = JSON.parse(match[1]) as {
      __DEFAULT_SCOPE__?: Record<string, unknown>;
    };
    const context = parsed.__DEFAULT_SCOPE__?.["webapp.app-context"] as Record<string, unknown> | undefined;
    if (!context) return {};
    const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
    const ab = context.abTestVersion as { versionName?: unknown } | undefined;
    return {
      wid: text(context.wid),
      region: text(context.region),
      odinId: text(context.odinId),
      csrfToken: text(context.csrfToken),
      abTest: text(ab?.versionName),
    };
  } catch {
    return {};
  }
}

function loginPairs(state: {
  deviceId: string;
  verifyFp: string;
  region: string;
  token?: string;
}): [string, string][] {
  const browserVersion = TIKTOK_UA.replace(/^Mozilla\//, "");
  const sharkExtra = JSON.stringify({
    aid: 1459,
    app_name: "Tik_Tok_Login",
    channel: "tiktok_web",
    device_platform: "web_pc",
    device_id: state.deviceId,
    region: state.region,
    priority_region: "",
    os: "mac",
    referer: "",
    cookie_enabled: true,
    screen_width: 1728,
    screen_height: 1117,
    browser_language: "en-US",
    browser_platform: "MacIntel",
    browser_name: "Mozilla",
    browser_version: browserVersion,
    browser_online: true,
    verifyFp: state.verifyFp,
    app_language: "en",
    webcast_language: "en",
    tz_name: "Europe/Budapest",
    is_page_visible: true,
    focus_state: true,
    is_fullscreen: false,
    history_len: 3,
    user_is_login: false,
    data_collection_enabled: false,
  });
  const pairs: [string, string][] = [
    ["next", encodeURIComponent(TIKTOK_ORIGIN)],
    ["multi_login", "1"],
    ["did", state.deviceId],
    ["locale", "en-US"],
    ["app_language", "en"],
    ["aid", "1459"],
    ["account_sdk_source", "web"],
    ["sdk_version", "2.1.12-tiktok"],
    ["language", "en-US"],
    ["verifyFp", state.verifyFp],
    ["target_aid", ""],
    ["standalone_aid", ""],
    ["shark_extra", encodeURIComponent(sharkExtra)],
  ];
  if (state.token) pairs.push(["token", encodeURIComponent(state.token)]);
  return pairs;
}

function signedLoginQuery(pairs: [string, string][], msToken = ""): string {
  const signed = signRequest(pairs, {
    userAgent: TIKTOK_UA,
    msToken,
    envCode: 65,
    ubCode: 14,
    scmVersion: LOGIN_SCM_VERSION,
    page: "www.tiktok.com/",
  });
  return signed.query;
}

function qrHeaders(csrfToken: string, cookies: Record<string, string>): Record<string, string> {
  return {
    "User-Agent": TIKTOK_UA,
    Accept: "application/json, text/javascript",
    "Accept-Language": "en-US,en;q=0.9",
    Priority: "u=1, i",
    Referer: LOGIN_PAGE,
    Origin: TIKTOK_ORIGIN,
    "sec-ch-ua": TIKTOK_SEC_CH_UA,
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"macOS"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
    "tt-ticket-guard-iteration-version": "0",
    "tt-ticket-guard-public-key": LOGIN_TICKET_GUARD_PUBLIC_KEY,
    "tt-ticket-guard-version": "2",
    "tt-ticket-guard-web-version": "1",
    "x-tt-passport-csrf-token": csrfToken,
    Cookie: cookieHeader(cookies),
  };
}

async function requestWithJar(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  jar: Record<string, string>,
): Promise<Response> {
  const response = await fetchImpl(url, {
    ...init,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  absorbSetCookies(response.headers, jar);
  return response;
}

async function fetchLoginPage(fetchImpl: typeof fetch, jar: Record<string, string>): Promise<string> {
  try {
    const response = await requestWithJar(
      fetchImpl,
      LOGIN_PAGE,
      {
        headers: {
          "User-Agent": TIKTOK_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          Referer: `${TIKTOK_ORIGIN}/`,
        },
      },
      jar,
    );
    if (!response.ok) return "";
    return await response.text();
  } catch {
    return "";
  }
}

async function startQrLogin(
  ticket: string,
  fetchImpl: typeof fetch,
): Promise<{ content: string; token: string } | null> {
  try {
    const cookies: Record<string, string> = {};
    const html = await fetchLoginPage(fetchImpl, cookies);
    const context = parseAppContext(html);
    const deviceId = context.wid || cookies.ttwid?.split("|")[2] || randomDeviceId();
    const verifyFp = randomVerifyFp();
    const region = context.region || "US";
    const csrfToken = cookies.tt_csrf_token || context.csrfToken || "";
    const pairs = loginPairs({ deviceId, verifyFp, region });
    const query = signedLoginQuery(pairs, cookies.msToken ?? "");

    let response = await requestWithJar(
      fetchImpl,
      `${TIKTOK_ORIGIN}/passport/web/get_qrcode/?${query}`,
      { headers: qrHeaders(csrfToken, cookies) },
      cookies,
    );
    let body = (await response.json().catch(() => null)) as {
      message?: string;
      data?: {
        token?: string;
        qrcode_index_url?: string;
        expire_time?: number;
      };
    } | null;

    if (!body?.data?.token || !body.data.qrcode_index_url) {
      // Fallback: the shorter well-known get_qrcode request still works when the signed variant is refused.
      response = await requestWithJar(
        fetchImpl,
        `${TIKTOK_ORIGIN}/passport/web/get_qrcode/?next=${encodeURIComponent(TIKTOK_ORIGIN)}&aid=1459`,
        {
          method: "POST",
          headers: {
            "User-Agent": TIKTOK_UA,
            Accept: "application/json, text/javascript",
            Referer: LOGIN_PAGE,
            "x-tt-passport-csrf-token": csrfToken,
          },
        },
        cookies,
      );
      body = (await response.json().catch(() => null)) as typeof body;
    }

    const data = body?.data;
    if (body?.message !== "success" || !data?.token || !data.qrcode_index_url) return null;

    const state: QrState = {
      ticket,
      qrToken: data.token,
      cookies,
      deviceId,
      verifyFp,
      region,
      odinId: context.odinId,
      csrfToken: cookies.tt_csrf_token || csrfToken,
      abTest: context.abTest,
      expireAt:
        typeof data.expire_time === "number" && data.expire_time > 0
          ? data.expire_time * 1000
          : Date.now() + 60_000,
    };
    return {
      content: data.qrcode_index_url,
      token: toBase64Url(JSON.stringify(state)),
    };
  } catch {
    return null;
  }
}

async function followRedirectsForCookies(
  fetchImpl: typeof fetch,
  startUrl: string,
  jar: Record<string, string>,
): Promise<void> {
  let url = startUrl;
  for (let i = 0; i < 6; i++) {
    let response: Response;
    try {
      response = await requestWithJar(
        fetchImpl,
        url,
        {
          redirect: "manual",
          headers: {
            "User-Agent": TIKTOK_UA,
            Accept: "application/json, text/javascript, text/html, */*",
            Referer: LOGIN_PAGE,
            Cookie: cookieHeader(jar),
          },
        },
        jar,
      );
    } catch {
      return;
    }
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) {
      await response.body?.cancel().catch(() => {});
      return;
    }
    await response.body?.cancel().catch(() => {});
    try {
      url = new URL(location, url).href;
    } catch {
      return;
    }
  }
}

function hasLoginState(cookies: Record<string, string>): boolean {
  return Boolean(
    cookies.sessionid || cookies.sessionid_ss || cookies.sid_tt || cookies.sid_guard,
  );
}

/** Some confirmed answers put the session in a field instead of Set-Cookie. */
function mergeSessionFields(data: Record<string, unknown> | undefined, jar: Record<string, string>): void {
  if (!data) return;
  for (const key of ["session_cookie", "cookie"]) {
    const value = data[key];
    if (typeof value === "string" && value) {
      Object.assign(jar, parseCookies(value));
    }
  }
  for (const key of ["sessionid", "session_id"]) {
    const value = data[key];
    if (typeof value === "string" && value && !jar.sessionid) jar.sessionid = value;
  }
  const auth = data.auth;
  if (auth && typeof auth === "object") {
    for (const key of ["sessionid", "session_id"]) {
      const value = (auth as Record<string, unknown>)[key];
      if (typeof value === "string" && value && !jar.sessionid) jar.sessionid = value;
    }
  }
}

async function checkQrLogin(
  token: string,
  fetchImpl: typeof fetch,
): Promise<QrCheck | null> {
  let state: QrState;
  try {
    const decoded = fromBase64Url(token);
    if (!decoded) return null;
    state = JSON.parse(decoded) as QrState;
    if (!state?.ticket || !state.qrToken || !state.cookies) return null;
  } catch {
    return null;
  }

  if (state.expireAt && state.expireAt < Date.now()) {
    return { status: "expired", ticket: state.ticket };
  }

  try {
    const pairs = loginPairs({
      deviceId: state.deviceId,
      verifyFp: state.verifyFp,
      region: state.region,
      token: state.qrToken,
    });
    const query = signedLoginQuery(pairs, state.cookies.msToken ?? "");
    const response = await requestWithJar(
      fetchImpl,
      `${QR_API}?${query}`,
      {
        redirect: "manual",
        headers: qrHeaders(state.cookies.tt_csrf_token || state.csrfToken, state.cookies),
      },
      state.cookies,
    );

    const cookies = { ...state.cookies };
    absorbSetCookies(response.headers, cookies);
    const redirectHeader = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && redirectHeader) {
      await response.body?.cancel().catch(() => {});
      try {
        await followRedirectsForCookies(fetchImpl, new URL(redirectHeader, QR_API).href, cookies);
      } catch {
        // fall through to the session check below
      }
      if (!hasLoginState(cookies)) {
        return {
          status: "expired",
          ticket: state.ticket,
          error: "TikTok confirmed the scan but did not hand over a session. Get a new QR code.",
        };
      }
      return finalizeConfirmed(fetchImpl, state, cookies);
    }

    const body = (await response.json().catch(() => null)) as {
      message?: string;
      data?: {
        status?: string | number;
        error_code?: number;
        description?: string;
        redirect_url?: string;
        session_cookie?: string;
        cookie?: string;
        sessionid?: string;
        session_id?: string;
        auth?: Record<string, unknown>;
      };
    } | null;
    if (!body) return null;

    if (body.message !== "success") {
      const errorCode = body.data?.error_code;
      if (errorCode === 7) return { status: "pending", ticket: state.ticket };
      if (errorCode === 2135) {
        return {
          status: "expired",
          ticket: state.ticket,
          error: "TikTok asked for identity verification (2FA). Sign in again with cookies instead.",
        };
      }
      const description = body.data?.description || `TikTok answered error ${errorCode ?? "unknown"}.`;
      return { status: "expired", ticket: state.ticket, error: description };
    }

    const rawStatus = body.data?.status;
    const status = typeof rawStatus === "string" ? rawStatus.toLowerCase() : String(rawStatus ?? "");
    if (status === "new" || status === "0") return { status: "pending", ticket: state.ticket };
    if (status === "scanned" || status === "1") return { status: "scanned", ticket: state.ticket };
    if (status === "expired" || status === "2") return { status: "expired", ticket: state.ticket };
    if (status !== "confirmed" && status !== "3" && status !== "success") {
      return { status: "expired", ticket: state.ticket };
    }

    // The session cookies can arrive with the answer, in the JSON, or after following redirect_url.
    mergeSessionFields(body.data as Record<string, unknown> | undefined, cookies);
    const redirectUrl = body.data?.redirect_url;
    if (!hasLoginState(cookies) && typeof redirectUrl === "string" && redirectUrl.trim()) {
      try {
        const target = new URL(redirectUrl, TIKTOK_ORIGIN).href;
        await followRedirectsForCookies(fetchImpl, target, cookies);
      } catch {
        // report below if still no session
      }
    }
    if (!hasLoginState(cookies)) {
      return {
        status: "expired",
        ticket: state.ticket,
        error: "TikTok confirmed the scan but did not hand over a session. Get a new QR code.",
      };
    }
    return finalizeConfirmed(fetchImpl, state, cookies);
  } catch {
    return null;
  }
}

async function finalizeConfirmed(
  fetchImpl: typeof fetch,
  state: QrState,
  cookies: Record<string, string>,
): Promise<QrCheck> {
  const account = await fetchAccountInfo(cookies, fetchImpl);
  const session: TiktokSession = {
    v: 1,
    cookies,
    deviceId: state.deviceId,
    region: state.region,
    odinId: state.odinId,
    csrfToken: cookies.tt_csrf_token || state.csrfToken,
    abTest: state.abTest,
    verifyFp: state.verifyFp,
    username: account?.username || undefined,
    userId: account?.userId || undefined,
    displayName: account?.name || undefined,
    avatar: account?.avatar || undefined,
  };
  return {
    status: "confirmed",
    ticket: state.ticket,
    code: toBase64Url(serializeSession(session)),
  };
}

function sessionTokens(credential: string): UpstreamResult {
  const session = parseSession(credential);
  if (!hasLoginCookie(session)) return { ok: false, rejected: true };
  const stored = serializeSession(session);
  return { ok: true, tokens: { access: stored, refresh: stored, expiresIn: SESSION_TTL_SECONDS } };
}

async function accountFromCredential(credential: string, fetchImpl: typeof fetch): Promise<UpstreamAccount> {
  const session = parseSession(credential);
  if (session.displayName || session.username) {
    return accountFromSession(session);
  }
  const info: TiktokAccountInfo | null = await fetchAccountInfo(session.cookies, fetchImpl);
  if (info) return { name: info.name, detail: info.detail, avatar: info.avatar };
  return { name: "TikTok user", detail: session.username ? `@${session.username}` : "", avatar: session.avatar || null };
}

export const TIKTOK_LOGIN: Upstream = {
  // The unofficial web API needs no pre-registered app, so there is no authorize redirect.
  authorizeUrl: () => null,
  exchange: (_env, code) => {
    const decoded = fromBase64Url(code);
    if (!decoded) return Promise.resolve({ ok: false, rejected: true });
    return Promise.resolve(sessionTokens(decoded));
  },
  refresh: (_env, refreshToken) => Promise.resolve(sessionTokens(refreshToken)),

  qr: {
    start: (_env, ticket, fetchImpl) => startQrLogin(ticket, fetchImpl),
    check: (_env, token, fetchImpl) => checkQrLogin(token, fetchImpl),
    account: (accessToken, fetchImpl) => accountFromCredential(accessToken, fetchImpl),
  },
};

/** Validates pasted TikTok cookies (used by the cookie fallback tab). */
export async function validateTiktokCredential(
  credential: string,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<
  | { ok: true; data: { credential: string; refresh: string; expiresIn: number; account: UpstreamAccount } }
  | { ok: false; status: number; error: string }
> {
  const session = parseSession(credential);
  if (!hasLoginCookie(session)) {
    return {
      ok: false,
      status: 400,
      error: "Those cookies have no sessionid. Copy the full Cookie header while signed in to tiktok.com.",
    };
  }
  let info: TiktokAccountInfo | null = null;
  try {
    info = await fetchAccountInfo(session.cookies, fetchImpl);
  } catch {
    info = null;
  }
  if (!info) {
    return {
      ok: false,
      status: 401,
      error: "TikTok rejected that session. Sign in to tiktok.com again and copy fresh cookies.",
    };
  }
  session.username = info.username || session.username;
  session.userId = info.userId || session.userId;
  session.displayName = info.name;
  session.avatar = info.avatar || undefined;
  const account: UpstreamAccount = {
    name: info.name,
    detail: info.detail,
    avatar: info.avatar,
  };
  const stored = serializeSession(session);
  return {
    ok: true,
    data: { credential: stored, refresh: stored, expiresIn: SESSION_TTL_SECONDS, account },
  };
}

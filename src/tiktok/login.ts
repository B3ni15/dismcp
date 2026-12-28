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
  probeAccountInfo,
  randomDeviceId,
  randomVerifyFp,
  serializeSession,
  toBase64Url,
  type TiktokAccountInfo,
  type TiktokSession,
} from "./session";

const LOGIN_PAGE = `${TIKTOK_ORIGIN}/login/qrcode`;
const CHECK_QR_URL = `${TIKTOK_ORIGIN}/passport/web/check_qrconnect/`;
const SHORTEN_URL = `${TIKTOK_ORIGIN}/shorten/?safe_token=true`;
const TIMEOUT_MS = 15_000;
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const LOGIN_SCM_VERSION = "1.0.0.417";
const LOGIN_TICKET_GUARD_PUBLIC_KEY =
  "BMfZl+/keYLdE+lGmdH2V5xBmDxCWi6+lFeuJstXEoPl4z3HmiUGTI6FHz+FeeI6t3ECvg+mzHxgnYTCpeg6uFU=";
const LOGIN_MSSDK_INFO = "6RS5jcr8H1p2U88fAP6qdtyxugcCwojZasVZpsm8R6hfT.cuZpdWxgjWeBlYW1158N1b2XgdCeI-8wlueeFxhibS.bM6YzULZvif1N-OLWaIMDT.zHb2ACxf4sul8YW6cA-UsCsM78sIOi477HaCVvW94Fizl2VPCDvB.9D33rsTYhFPB1vz059XYpnPHz1neIuEe-zi.ElxvyHVZX7hPZpqny3Wh1GIHKy15x.YUmwPQwepc3Mdad8NgFxNYIk04r4sHhCDFKiHcQQi-Iw1ukcanlXT5OZH5Iz8aW1xBSRtfNocOrCe4vZmV1AZMpMqPa0rNijrj-3HGJWq7CdyzgKolf4nN3LjbOCat.RLNSgGS079yLxEJ5homy5J-jhswBmkwlKKknz3lGd46BO.pDZqVILfF13njnnsu550COo4lz.lmr9DOuWIVIBeb8xuQRJqfwYO.WRHi4I-UJ-8dCPicngGAFyrzkJ7dKX-VIRVGstKE07VcjZZ-1XLsZaxiOF9jL-cu6bqZyW32mtRGYd0gtmcMGY-Pq7AF292e4St0d4BkkY8iZTBbKd.dflYfbgThmrg5YvUqDnz6PwtVs7cXG3SNYW8fVVd9dSh5XdAMVZLyzNnDKr2-OmgLyJVAVsz7vlGAPSbXSZiLCxCwsfPKkDJJJd1pCNKXexWDoeViVWYHxaqAOQXZK16DTloF5fc2WwxWT5dzBJwScPUhW.6q4mAZwL3TBv09ztVETJCGWaFg8kY2lE1fFZvIZTgLsyw7a-aLas4PBsGwnF.SJvGyCjsZsznU9x5Gq8RpmNLMXZtY4zvs7g88lngZNe8ZrPGfJcvFdsZRaNikWxBgqGhyddBHe6DqavvsEOnYp9IJwnTX3oaw3j6AeiwLcAbD9Sp3lwzVZrvUGUSJqFjTIW76.Ww3HeJEogBh8WGg9trg2OXjnSxhoDFeHwr27AtVH9BtdfjOUpV9qZJdm2qE0Sh0RnNEa4NcqVuGPdyUXAShVKjgK7huXFNZy0mAE8yHlmVdDBHfCTlGrlyjgtjKbOMEtmzDDtld4rFzG3tWSPs-7MSDxz2tYgeOMCb-qzC3rE5eEh5AcTsgbFBmcYd.LjI5yXv9O5ugUv2LZSFeFCMmNzwYZ1IstpE18Ibfqa2ltbQZj56rOSJAHp6IEnFrjljrz7xZunHMW0FlBWF2SE110Tt0Sofnutv2Mwjzh8hFqishjEm-di8WVZI9WATr1BAAEZgsCXy5u6uRdnoDCl.3DD6Z8Gp5OxGL4m4ovtXy4rXO-Z0Qu4nCNHIeTlQq.i9VeJ-AfeGrBLluqe1duaF95f1hNUwGeZKCFqP3j1e1qqLxCsbsO5UfSbdTuRY.sSciidTY-Vu4-H.p4DmElgFmDp.5-sQV1sWWDNaaPIPGOIE7XTYC2MeeQrawhrk94AppKJxvnegNSIEC-F.yp0wQd7Y.pai6KSV4rLfzNM-6MKnaGk9iljsTZngqeLNHIydh2-Q0Pfz6ErQzgWp5aWhhTjU4TAWcu6lfKVuLSRXnaowhcsx9DB7deLyNs.FVOx1K07vYkzwcrvqBbgJytcvqdaGaS5n-c3pj5ezRZ5gR2t.-cqBNuY1EvNelHiXmC.Au5x2FoD2ObRYqKkf5N.vsXWdNsZl-2vHW61H859zdMdEbJ7dsItaJJdFhHY3T9SvUH17MWeq1VtkKKQ6EnqCt0DnnSYUhgYqbVD-WBgDQj-564sDybz2f-xHCgfUSo83uNWubdBCr-cQikyFY.q6wyy5u07DGqJGMdlS9EhREDUZ1Ldb00l1pRY9J8gWkYcTk-sStLeUkvq13fn63yxshT6JHHnby3Y6DeNjITZmpJ-W6BjFunraxcmne67sk1tF7ZPSBhnJAL6sJmrw2x.68foHiG9vW6lUuvESCrDpGVQH3kDUngEeVwvqsYhoclDW6IlPVn2QD1KJJ.4mSDC5qxoAB8RwAqTuedy0c2xzBWEGaVQwGkWr11uulv2M0l6pa01cLJKxBvhbdYdbPvFZZ5sYIqz6K6XOSUpAQ4nlzfFP8k-icXuvuYlWhSl5Wo2zmrFMNRoUIMe6R7qD4YCQbn5dGevUY-TESkJOnZ4rvQLzh188R4kaLDyb1SW.xmLoeuMfjNbWN2LLjmHa36GQYEqMqWfrCbC1x-PRWEw0eVNmqNOFrpIQY20U5XbzvyhclJdoHMm.v-2YwDVGa-OlETHrtxx-Rwsvm9S6o-eu9ukknucfARt1TUeJn6eZ9WuuCZ-IqFwEJzB7BmL6CvWyCJFkeqUVvoMuHmZtXXmTY7LYqpoE1fHLfIMbtfzTzQeXOr6K5MsjzwUaszROpy9yUp8LwZ77iVeY7hs9mYQ.tiH4m-asSQG5HssKkbMoisKLwvHUr.nALH5i-5t9gcAec2sO5wiyupIkm5mxNMNBonuUMUq.NccklU4JeqNJSWI7y8niDp43U5H1lUpbwsFot59hEwDhOtGX81J-4a9y4fV.wtfdJN2rV2MRMrgxX..qWX231tphH9Oy-YNyshbd5B.AKBzEC1E3Nwit9-QrWFvMrSOKnBUpDfpRMe9boI-JP5TFXjqtppi6K3-x2V6qVYYiD9A0Lgyn-T.R07DR4363vd8lrd9v6gyfsrGeomMtnwzE6DQKI3cJwcxAAMHsYbSkqI-g1DFdI43RkpwoSLDWd1c9PK8573Y8hbigYmnC7b9WA.lNbpqNQEm8YPNJEgaArZ.XGt3mZrWB2hIqXDh993pglilE1bAK7YhwbRMWFzfjYlW30j6gvj-iPMxPwyWrLpb3XJJI8ljPNs33yej39b4bdoNsmwz97rxwWmTIrTNKa0l2lUgBkyHERug5DKlRR.7kf5bUQwvtEZAAB8GkUtLS5YZ0Oo6eht.95toiYnCGgGcfiWLma6-WHf-GKs0cfFx5FmNUKryyUG-68aVJz495KfOkyHlFHM9DEZEHVbGuz3mPA9pCnyJNXAcLsI-3YT9mGC9NMeEx.rt2PZmVT5jabpkL1Ln9UQllIslJP5Y8cM7bpmEG960neT-rCcG74Rn0avZaLZXw1H2AcVEfe62ZXs63FLHF-zm4eesHQgaGUNyzM.d.F2FWrEGRWvtwpe5i-q1fS87S4nSuPG-b0XlxJ65O6c1xC5ba8krUwPt3zuu1ed7h5GM4lRABWpK3T5b894qvWwa8XPXjIVanZb10ne8-z7PFmaSScVO1qSGvzLg.Pmdr1brYKTltBJ20Ijph9ZKwwK.IGpfX.0Xn5lOrlwrMFf9SDrX9JLJsYyPhMrZsox8JhZJG1FN7nijIy0H2RguJZX7vg5cuSOxi3dZEtA0HusAcbGM6-P8NAF1lh4YiZZKbPyJaaKD2q-KtOBoh.xWDFAT9krBdHkVeWZYjHLeaM1uCPwx1uF.iFpAfC0NuKcKhrJIm-QPzRTGjDLaMqvSuuhCY3RDLE75SmwlCoMeX4gO5tgcO6c7Wrw-FGC6pJMzixSLwRUkCdy52N5Dedse2iQo8qH0N8wV1leUC.T2mjWscV5-LoLy1.nr7LobAl2CQcMHbA8cUVqzHipczyxBu8DiwPh3dMSSoduTmxCkkzH97kw62gwMhNsaUv6ssQQwC7X4lmkZMPWdA5slIu49QXL2F3jYDA5IUYHX14puF-ZhNZe9LS17V30OKm3SGd6Zi0kvOK1JuJbWFjC7CwWuetbdnut1VhbBkw0B2VT8sBNIxezApqRpfjhvN4mvILcDvMuUq4l.plJI=";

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
  clientSecret: string;
  ttwidMigrationTicket?: string;
  cookies: Record<string, string>;
  deviceId: string;
  verifyFp: string;
  region: string;
  odinId?: string;
  csrfToken: string;
  abTest?: string;
  expireAt: number;
  /** Identity verification (error_code 2135) state kept between polls. */
  verifyPassportTicket?: string;
  verifyPseudoId?: string;
  verifyChallengeType?: number;
  verifyTarget?: string;
  verifyCodeSent?: boolean;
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

/** Official web login QR: 8 random chars from 0-9 A-Z, placed in next_url as client_secret. */
function randomClientSecret(): string {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let out = "";
  for (const byte of bytes) out += alphabet[byte % alphabet.length]!;
  return out;
}

function sharkExtra(state: { deviceId: string; verifyFp: string; region: string }): string {
  return JSON.stringify({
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
    browser_version: TIKTOK_UA.replace(/^Mozilla\//, ""),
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
}

/** Query pairs of the official TikTok account SDK (unified_sdk=1, sdk_version 1.0.19, etc.). */
function accountSdkPairs(
  state: { deviceId: string; verifyFp: string; region: string },
  extra: [string, string][],
): [string, string][] {
  return [
    ["aid", "1459"],
    ["multi_login", "1"],
    ["did", state.deviceId],
    ["account_sdk_source", "web"],
    ["sdk_version", '"1.0.19"'],
    ["language", "en"],
    ["unified_sdk", "1"],
    ["verifyFp", state.verifyFp],
    ["shark_extra", encodeURIComponent(sharkExtra(state))],
    ["target_aid", ""],
    ["standalone_aid", ""],
    ...extra,
  ];
}

function signedLoginQuery(pairs: [string, string][]): string {
  return signRequest(pairs, {
    userAgent: TIKTOK_UA,
    msToken: "",
    envCode: 65,
    ubCode: 14,
    scmVersion: LOGIN_SCM_VERSION,
    page: "www.tiktok.com/",
  }).query;
}

function qrHeaders(ttwidTicket: string | undefined, cookies: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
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
    "x-mssdk-info": LOGIN_MSSDK_INFO,
    "x-tt-passport-csrf-token": "",
    Cookie: cookieHeader(cookies),
  };
  if (ttwidTicket) headers["x-tt-passport-ttwid-ticket"] = ttwidTicket;
  return headers;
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

/** Rebuilds qrcode_index_url exactly like TikTok's login page: client_secret + app_type + shorten. */
function officialQrTarget(indexUrl: string, clientSecret: string): string {
  const url = new URL(indexUrl);
  const nextUrl = url.searchParams.get("next_url") || `${TIKTOK_ORIGIN}/passport/web/scan_qrcode/`;
  const params = new URLSearchParams();
  for (const [key, value] of url.searchParams) {
    if (key !== "next_url") params.append(key, value);
  }
  params.append("app_type", "m");
  params.append("next_url", `${nextUrl}?client_secret=${clientSecret}`);
  return `${url.origin}${url.pathname}?${params.toString()}`;
}

async function shortenQrUrl(
  fetchImpl: typeof fetch,
  target: string,
  cookies: Record<string, string>,
): Promise<string> {
  try {
    const response = await requestWithJar(
      fetchImpl,
      SHORTEN_URL,
      {
        method: "POST",
        headers: {
          "User-Agent": TIKTOK_UA,
          Accept: "application/json, text/plain, */*",
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: LOGIN_PAGE,
          Origin: TIKTOK_ORIGIN,
          Cookie: cookieHeader(cookies),
        },
        body: new URLSearchParams({
          belong: "tiktok-webapp-qrcode",
          persist: "0",
          expired_time: "3600",
          targets: target,
        }).toString(),
      },
      cookies,
    );
    if (!response.ok) return target;
    const body = (await response.json().catch(() => null)) as {
      data?: Array<{ short_url?: string }>;
    } | null;
    const shortUrl = body?.data?.[0]?.short_url;
    return typeof shortUrl === "string" && shortUrl ? shortUrl : target;
  } catch {
    return target;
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
    const stateBase = { deviceId, verifyFp, region };
    const query = signedLoginQuery(
      accountSdkPairs(stateBase, [
        ["next", encodeURIComponent(TIKTOK_ORIGIN)],
        ["browser_name", "Mozilla"],
      ]),
    );

    let response = await requestWithJar(
      fetchImpl,
      `${TIKTOK_ORIGIN}/passport/web/get_qrcode/?${query}`,
      { headers: qrHeaders(undefined, cookies) },
      cookies,
    );
    let body = (await response.json().catch(() => null)) as {
      message?: string;
      data?: {
        token?: string;
        qrcode_index_url?: string;
        expire_time?: number;
        ttwid_migration_ticket?: string;
      };
    } | null;

    if (!body?.data?.token || !body.data.qrcode_index_url) {
      // Fallback: the shorter get_qrcode request still returns a usable token + qrcode_index_url.
      response = await requestWithJar(
        fetchImpl,
        `${TIKTOK_ORIGIN}/passport/web/get_qrcode/?next=${encodeURIComponent(TIKTOK_ORIGIN)}&aid=1459`,
        {
          method: "POST",
          headers: {
            "User-Agent": TIKTOK_UA,
            Accept: "application/json, text/javascript",
            Referer: LOGIN_PAGE,
            "x-tt-passport-csrf-token": "",
          },
        },
        cookies,
      );
      body = (await response.json().catch(() => null)) as typeof body;
    }

    const data = body?.data;
    if (body?.message !== "success" || !data?.token || !data.qrcode_index_url) return null;

    const clientSecret = randomClientSecret();
    const target = officialQrTarget(data.qrcode_index_url, clientSecret);
    const content = await shortenQrUrl(fetchImpl, target, cookies);
    const state: QrState = {
      ticket,
      qrToken: data.token,
      clientSecret,
      ttwidMigrationTicket:
        typeof data.ttwid_migration_ticket === "string" ? data.ttwid_migration_ticket : undefined,
      cookies,
      deviceId,
      verifyFp,
      region,
      odinId: context.odinId,
      csrfToken: cookies.tt_csrf_token || context.csrfToken || "",
      abTest: context.abTest,
      expireAt:
        typeof data.expire_time === "number" && data.expire_time > 0
          ? data.expire_time * 1000
          : Date.now() + 60_000,
    };
    return {
      content,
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

function findNestedString(value: unknown, key: string, depth = 0): string | undefined {
  if (!value || typeof value !== "object" || depth > 6) return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findNestedString(item, key, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const direct = record[key];
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  for (const nested of Object.values(record)) {
    const found = findNestedString(nested, key, depth + 1);
    if (found) return found;
  }
  return undefined;
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

interface IdvChallenge {
  passportTicket: string;
  pseudoId: string;
  challengeType: number;
  target: string;
}

/**
 * Reads error_code 2135's passport ticket and the email/SMS factor from the decision header.
 * Factor types: 1 = SMS, 2 = email (actions 1/2 SMS, 3/4 email in AAAS).
 */
function extractIdvChallenge(response: Response, data: Record<string, unknown> | undefined): IdvChallenge | null {
  const header = response.headers.get("x-tt-verify-idv-decision-conf");
  const sources: unknown[] = [];
  if (header) {
    let decoded = header.trim();
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // keep as is
    }
    sources.push(parseMaybeJson(decoded), parseMaybeJson(header));
  }
  if (data) {
    sources.push(
      data,
      parseMaybeJson(data.verify_center_decision_conf),
      parseMaybeJson(data.verify_center_secondary_decision_conf),
      parseMaybeJson(data.verify_idv_decision_conf),
    );
  }
  let passportTicket = "";
  let fallbackPseudo = "";
  let chosen: { type: number; pseudoId: string; info: string } | null = null;
  for (const source of sources) {
    if (!passportTicket) passportTicket = findNestedString(source, "passport_ticket") ?? "";
    if (!fallbackPseudo) fallbackPseudo = findNestedString(source, "pseudo_id") ?? "";
    if (!chosen && source && typeof source === "object") {
      const extras: unknown[] = [];
      const collect = (value: unknown, depth = 0) => {
        if (!value || typeof value !== "object" || depth > 5) return;
        if (Array.isArray(value)) {
          for (const item of value) collect(item, depth + 1);
          return;
        }
        const record = value as Record<string, unknown>;
        if (Array.isArray(record.extra)) {
          for (const item of record.extra) extras.push(item);
        }
        for (const nested of Object.values(record)) collect(parseMaybeJson(nested) ?? nested, depth + 1);
      };
      collect(source);
      const factors = extras
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const record = item as Record<string, unknown>;
          const type = Number(record.type);
          const pseudoId = typeof record.pseudo_id === "string" ? record.pseudo_id : "";
          const info = typeof record.info === "string" ? record.info : "";
          if (!Number.isFinite(type) || !pseudoId) return null;
          return { type, pseudoId, info };
        })
        .filter((item): item is { type: number; pseudoId: string; info: string } => item !== null);
      chosen = factors.find((factor) => factor.type === 2) ?? factors.find((factor) => factor.type === 1) ?? null;
    }
    if (passportTicket && chosen) break;
  }
  if (!passportTicket && data && typeof data.passport_ticket === "string") {
    passportTicket = data.passport_ticket;
  }
  if (!passportTicket) return null;
  if (chosen) {
    return {
      passportTicket,
      pseudoId: chosen.pseudoId,
      challengeType: chosen.type,
      target: chosen.info,
    };
  }
  return {
    passportTicket,
    pseudoId: fallbackPseudo || "PID00000000000000000",
    challengeType: 2,
    target: "",
  };
}

function hexEncodeAscii(text: string): string {
  let out = "";
  for (const char of text) {
    out += char.charCodeAt(0).toString(16).padStart(2, "0");
  }
  return out;
}

/** Calls TikTok's AAAS identity verification endpoint (action 3 = send code, action 4 = submit code). */
async function aaasAuthenticate(
  fetchImpl: typeof fetch,
  state: QrState,
  action: "send" | "submit",
  code?: string,
): Promise<{ ok: boolean; message?: string }> {
  const challengeType = state.verifyChallengeType === 1 ? 1 : 2;
  const sendAction = challengeType === 1 ? "1" : "3";
  const submitAction = challengeType === 1 ? "2" : "4";
  const form = new URLSearchParams();
  form.set("aid", "1459");
  form.set("pseudo_id", state.verifyPseudoId || "PID00000000000000000");
  form.set("passport_ticket", state.verifyPassportTicket || "");
  form.set("mix_mode", action === "send" ? "0" : "1");
  form.set("fixed_mix_mode", action === "send" ? "0" : "1");
  form.set("challenge_type", String(challengeType));
  form.set("action", action === "send" ? sendAction : submitAction);
  if (action === "submit") form.set("code", hexEncodeAscii(code ?? ""));
  try {
    const response = await requestWithJar(
      fetchImpl,
      "https://web-sg.tiktok.com/passport/aaas/authenticate/",
      {
        method: "POST",
        headers: {
          "User-Agent": TIKTOK_UA,
          Accept: "application/json, text/plain, */*",
          "Accept-Language": "en-US,en;q=0.9",
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: LOGIN_PAGE,
          Origin: TIKTOK_ORIGIN,
          "x-tt-passport-csrf-token": state.cookies.tt_csrf_token || state.csrfToken || "",
          Cookie: cookieHeader(state.cookies),
        },
        body: form.toString(),
      },
      state.cookies,
    );
    const body = (await response.json().catch(() => null)) as {
      message?: string;
      data?: { description?: string; error_code?: number };
    } | null;
    if (!response.ok) return { ok: false, message: `TikTok answered HTTP ${response.status}.` };
    if (!body) return { ok: false, message: "TikTok returned an unexpected answer." };
    if (body.message === "success") return { ok: true };
    return {
      ok: false,
      message: body.data?.description || (body.message === "error" ? `TikTok error ${body.data?.error_code ?? "unknown"}` : undefined),
    };
  } catch {
    return { ok: false, message: "Could not reach TikTok." };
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
  for (const keys of [["sessionid", "session_id"], ["sessionid_ss", "session_id_ss"]]) {
    for (const key of keys) {
      const value = data[key];
      if (typeof value === "string" && value && !jar[key]) jar[key] = value;
    }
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
  submittedCode?: string,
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
  const stateToken = () => toBase64Url(JSON.stringify(state));

  try {
    // Identity verification was requested after the scan: send or submit the code.
    if (state.verifyPassportTicket) {
      if (!state.verifyCodeSent) {
        const sent = await aaasAuthenticate(fetchImpl, state, "send");
        if (!sent.ok) {
          return {
            status: "verify",
            ticket: state.ticket,
            message: "TikTok wants to verify it's you, but sending the verification code failed.",
            error: sent.message || "TikTok did not send the code.",
            nextToken: stateToken(),
          };
        }
        state.verifyCodeSent = true;
      }
      const code = submittedCode?.trim() || "";
      if (!code) {
        return {
          status: "verify",
          ticket: state.ticket,
          message: "TikTok asked to verify it's you. Enter the code TikTok sent to your email or phone.",
          nextToken: stateToken(),
        };
      }
      const verified = await aaasAuthenticate(fetchImpl, state, "submit", code);
      if (!verified.ok) {
        return {
          status: "verify",
          ticket: state.ticket,
          message: "That code was not accepted. Check it and try again.",
          error: verified.message || "TikTok rejected the verification code.",
          nextToken: stateToken(),
        };
      }
      delete state.verifyPassportTicket;
      delete state.verifyPseudoId;
      delete state.verifyChallengeType;
      delete state.verifyTarget;
      delete state.verifyCodeSent;
    }

    const query = signedLoginQuery(
      accountSdkPairs(state, [
        ["next", encodeURIComponent(TIKTOK_ORIGIN)],
        ["token", encodeURIComponent(state.qrToken)],
      ]),
    );
    const response = await requestWithJar(
      fetchImpl,
      `${CHECK_QR_URL}?${query}`,
      {
        redirect: "manual",
        headers: qrHeaders(state.ttwidMigrationTicket, state.cookies),
      },
      state.cookies,
    );

    const cookies = { ...state.cookies };
    absorbSetCookies(response.headers, cookies);
    const redirectHeader = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && redirectHeader) {
      await response.body?.cancel().catch(() => {});
      try {
        await followRedirectsForCookies(fetchImpl, new URL(redirectHeader, CHECK_QR_URL).href, cookies);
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
        client_secret?: string;
        ttwid_migration_ticket?: string;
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
        const dataRecord = (body.data ?? {}) as Record<string, unknown>;
        const challenge = extractIdvChallenge(response, dataRecord);
        if (!challenge) {
          return {
            status: "expired",
            ticket: state.ticket,
            error: "TikTok asked for identity verification but did not provide a verification ticket. Sign in with cookies instead.",
          };
        }
        state.verifyPassportTicket = challenge.passportTicket;
        state.verifyPseudoId = challenge.pseudoId;
        state.verifyChallengeType = challenge.challengeType;
        state.verifyTarget = challenge.target || undefined;
        state.verifyCodeSent = false;
        const sent = await aaasAuthenticate(fetchImpl, state, "send");
        if (!sent.ok) {
          return {
            status: "verify",
            ticket: state.ticket,
            message: "TikTok wants to verify it's you, but sending the verification code failed.",
            error: sent.message || "TikTok did not send the code.",
            nextToken: stateToken(),
          };
        }
        state.verifyCodeSent = true;
        const where = challenge.target ? ` (${challenge.target})` : "";
        return {
          status: "verify",
          ticket: state.ticket,
          message: `TikTok asked to verify it's you. We sent a code to your email or phone${where}. Enter it below.`,
          nextToken: stateToken(),
        };
      }
      const description = body.data?.description || `TikTok answered error ${errorCode ?? "unknown"}.`;
      return { status: "expired", ticket: state.ticket, error: description };
    }

    const rawStatus = body.data?.status;
    const status = typeof rawStatus === "string" ? rawStatus.toLowerCase() : String(rawStatus ?? "");
    const returnedSecret = typeof body.data?.client_secret === "string" ? body.data.client_secret : "";
    const secretMismatch =
      Boolean(returnedSecret) && Boolean(state.clientSecret) && returnedSecret !== state.clientSecret;

    if (status === "new" || status === "0") return { status: "pending", ticket: state.ticket };
    if (status === "scanned" || status === "1") {
      if (secretMismatch) return { status: "pending", ticket: state.ticket };
      return { status: "scanned", ticket: state.ticket };
    }
    if (status === "expired" || status === "2") return { status: "expired", ticket: state.ticket };
    if (status !== "confirmed" && status !== "3" && status !== "success") {
      return { status: "expired", ticket: state.ticket };
    }
    if (secretMismatch) {
      return {
        status: "expired",
        ticket: state.ticket,
        error: "The TikTok answer could not be verified. Get a new QR code.",
      };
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
  const region =
    (cookies["store-country-code"] || state.region || "US").toUpperCase();
  const session: TiktokSession = {
    v: 1,
    cookies,
    deviceId: state.deviceId,
    region,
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

/** Cheapest check of a sealed TikTok session: "invalid" signs the MCP client out, "unavailable" does not. */
export async function checkTiktokSession(
  credential: string,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<"ok" | "invalid" | "unavailable"> {
  const session = parseSession(credential);
  if (!hasLoginCookie(session)) return "invalid";
  const probe = await probeAccountInfo(session.cookies, fetchImpl);
  return probe.status;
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
  // A refresh must prove the TikTok session is still alive; a dead session ends the MCP sign-in.
  refresh: async (_env, refreshToken, fetchImpl) => {
    const status = await checkTiktokSession(refreshToken, fetchImpl);
    if (status === "invalid") return { ok: false, rejected: true };
    if (status === "unavailable") return { ok: false, rejected: false };
    return sessionTokens(refreshToken);
  },

  qr: {
    start: (_env, ticket, fetchImpl) => startQrLogin(ticket, fetchImpl),
    check: (_env, token, fetchImpl, code) => checkQrLogin(token, fetchImpl, code),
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
  const probe = await probeAccountInfo(session.cookies, fetchImpl);
  if (probe.status !== "ok") {
    if (probe.status === "unavailable") {
      return { ok: false, status: 503, error: "Could not reach TikTok to check that session. Try again later." };
    }
    return {
      ok: false,
      status: 401,
      error: "TikTok rejected that session. Sign in to tiktok.com again and copy fresh cookies.",
    };
  }
  const info: TiktokAccountInfo = probe.account;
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

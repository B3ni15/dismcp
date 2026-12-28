import { redactToken, toolError } from "../auth";
import type { ToolResult } from "../mcp/service";
import { crc32Hex, signAwsV4 } from "./aws";
import { TiktokDm, type DmMessage } from "./dm";
import { ticketGuardHeaders } from "./security";
import { encodeQuery, signRequest } from "./sign";
import {
  TIKTOK_BROWSER_VERSION,
  TIKTOK_ORIGIN,
  TIKTOK_SEC_CH_UA,
  TIKTOK_UA,
  absorbSetCookies,
  accountFromSession,
  cookieHeader,
  errorText,
  fetchAccountInfo,
  hasLoginCookie,
  parseImApi,
  parseSession,
  randomVerifyFp,
  serializeSession,
  type TiktokSession,
} from "./session";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type QueryValue = string | number | boolean | undefined | null;

export type TiktokHost =
  | "www.tiktok.com"
  | "im-api-sg.tiktok.com"
  | "studio.tiktok.com"
  | "webcast.tiktok.com";

const HOSTS: Record<TiktokHost, string> = {
  "www.tiktok.com": TIKTOK_ORIGIN,
  "im-api-sg.tiktok.com": "https://im-api-sg.tiktok.com",
  "studio.tiktok.com": "https://studio.tiktok.com",
  "webcast.tiktok.com": "https://webcast.tiktok.com",
};

const TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 5 * 60_000;
const MAX_VIDEO_BYTES = 64_000_000;
const STUDIO_UPLOAD_REFERER = `${TIKTOK_ORIGIN}/tiktokstudio/upload?from=webapp&tab=video`;
const STUDIO_CONTENT_REFERER = `${TIKTOK_ORIGIN}/tiktokstudio/content`;
const VIDEO_TYPES: Record<string, string> = { mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" };

export interface TiktokRequestOptions {
  method?: HttpMethod;
  query?: Record<string, QueryValue>;
  body?: unknown;
  form?: boolean;
  referer?: string;
  fromPage?: string;
  envCode?: number;
  ubCode?: number;
  sign?: boolean;
  bare?: boolean;
  page?: string;
  host?: TiktokHost;
  headers?: Record<string, string>;
  timeoutMs?: number;
  allowEmpty?: boolean;
}

export interface TiktokUploadOptions {
  videoUrl: string;
  caption?: string;
  visibility?: "public" | "friends" | "private";
  allowComment?: boolean;
  allowDuet?: boolean;
  allowStitch?: boolean;
  scheduleSeconds?: number;
}

function isSafeApiPath(path: string): boolean {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return false;
  if (path.includes("://") || path.includes("\\") || /\s/.test(path)) return false;
  return /^[A-Za-z0-9@._~!$&'()*+,;=:%/-]+$/.test(path);
}

function videoTypeFromResponse(response: Response, url: URL): string | null {
  const type = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (Object.values(VIDEO_TYPES).includes(type)) return type;
  if (type && type !== "application/octet-stream" && type !== "binary/octet-stream") return null;
  return VIDEO_TYPES[url.pathname.split(".").pop()!.toLowerCase()] ?? null;
}

function stripAt(username: string): string {
  return username.trim().replace(/^@+/, "");
}

function parseRehydration(html: string): Record<string, unknown> | null {
  const match =
    /<script[^>]+id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!match?.[1]) return null;
  try {
    return JSON.parse(match[1]) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function extractVttText(vtt: string): string {
  const lines = vtt.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  let skipNext = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      skipNext = false;
      continue;
    }
    if (line.startsWith("WEBVTT") || line.startsWith("NOTE") || line.startsWith("STYLE") || line.startsWith("REGION")) {
      continue;
    }
    if (line.includes("-->") || /^\d+$/.test(line)) {
      skipNext = true;
      continue;
    }
    if (skipNext) {
      out.push(line.replace(/<[^>]+>/g, "").trim());
    }
  }
  const unique: string[] = [];
  for (const line of out) {
    if (line && unique[unique.length - 1] !== line) unique.push(line);
  }
  return unique.join(" ").replace(/\s+/g, " ").trim();
}

/** Client for TikTok's unofficial web API. The credential lives only as long as this instance. */
export class TiktokClient {
  private session: TiktokSession;
  private readonly fetchImpl: typeof fetch;
  private readonly secrets: string[];
  private contextLoaded = false;
  private imApiLoaded = false;

  constructor(
    private readonly credential: string,
    fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ) {
    this.session = parseSession(credential);
    this.fetchImpl = fetchImpl;
    this.secrets = [credential, ...Object.values(this.session.cookies)].filter(
      (value) => typeof value === "string" && value.length > 4,
    );
    if (!this.session.verifyFp) this.session.verifyFp = randomVerifyFp();
    if (!this.session.region) {
      this.session.region =
        this.session.cookies["store-country-code"] || this.session.cookies["store-country-code-region"] || "US";
    }
  }

  private redact(text: string): string {
    let output = text;
    for (const secret of this.secrets) output = redactToken(output, secret);
    return output;
  }

  private fail(text: string): ToolResult {
    return { ok: false, result: toolError(this.redact(text)) };
  }

  /** Fills wid/odinId/region/abTest from the public page for sessions imported from cookies. */
  private async ensureContext(): Promise<void> {
    if (this.contextLoaded) return;
    this.contextLoaded = true;
    if (this.session.deviceId && this.session.region && this.session.odinId) return;
    try {
      const response = await this.fetchImpl(`${TIKTOK_ORIGIN}/explore`, {
        headers: {
          "User-Agent": TIKTOK_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          ...(Object.keys(this.session.cookies).length ? { Cookie: cookieHeader(this.session.cookies) } : {}),
        },
        signal: AbortSignal.timeout(15_000),
      });
      absorbSetCookies(response.headers, this.session.cookies);
      if (!response.ok) return;
      const html = await response.text();
      const parsed = parseRehydration(html);
      const scope = parsed?.__DEFAULT_SCOPE__ as Record<string, unknown> | undefined;
      const context = scope?.["webapp.app-context"] as Record<string, unknown> | undefined;
      const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
      this.session.imApi = parseImApi(html) ?? this.session.imApi;
      this.imApiLoaded = true;
      if (!context) return;
      this.session.deviceId = text(context.wid) ?? this.session.deviceId;
      this.session.region = text(context.region) ?? this.session.region;
      this.session.odinId = text(context.odinId) ?? this.session.odinId;
      this.session.csrfToken =
        text(context.csrfToken) ?? this.session.csrfToken ?? this.session.cookies.tt_csrf_token;
      const ab = context.abTestVersion as { versionName?: unknown } | undefined;
      this.session.abTest = text(ab?.versionName) ?? this.session.abTest;
    } catch {
      // keep the session usable with whatever hints it already has
    }
  }

  /** Resolves the region's IM API host from TikTok's `api-domains` page config. */
  private async ensureImApi(): Promise<void> {
    if (this.imApiLoaded || this.session.imApi) return;
    this.imApiLoaded = true;
    try {
      const response = await this.fetchImpl(`${TIKTOK_ORIGIN}/explore`, {
        headers: {
          "User-Agent": TIKTOK_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          ...(Object.keys(this.session.cookies).length ? { Cookie: cookieHeader(this.session.cookies) } : {}),
        },
        signal: AbortSignal.timeout(15_000),
      });
      absorbSetCookies(response.headers, this.session.cookies);
      if (!response.ok) return;
      this.session.imApi = parseImApi(await response.text()) ?? this.session.imApi;
    } catch {
      // fall back to the default IM host
    }
  }

  private commonPairs(options: TiktokRequestOptions): [string, string][] {
    const region = this.session.region || "US";
    const referer = options.referer ?? `${TIKTOK_ORIGIN}/`;
    const pairs: [string, string][] = [
      ["WebIdLastTime", String(Math.floor(Date.now() / 1000))],
      ["aid", "1988"],
      ["app_language", "en"],
      ["app_name", "tiktok_web"],
      ["browser_language", "en-US"],
      ["browser_name", "Mozilla"],
      ["browser_online", "true"],
      ["browser_platform", "MacIntel"],
      ["browser_version", TIKTOK_BROWSER_VERSION],
      ["channel", "tiktok_web"],
      ["cookie_enabled", "true"],
      ["data_collection_enabled", "true"],
      ["device_id", this.session.deviceId || ""],
      ["device_platform", "web_pc"],
      ["focus_state", "true"],
      ...(options.fromPage ? ([["from_page", options.fromPage]] as [string, string][]) : []),
      ["history_len", "3"],
      ["is_fullscreen", "false"],
      ["is_page_visible", "true"],
      ["language", "en"],
      ...(this.session.odinId ? ([["odinId", this.session.odinId]] as [string, string][]) : []),
      ["os", "mac"],
      ["priority_region", region],
      ["referer", referer],
      ["region", region],
      ["root_referer", `${TIKTOK_ORIGIN}/`],
      ["screen_height", "1117"],
      ["screen_width", "1728"],
      ["tz_name", "Europe/Budapest"],
      ["user_is_login", hasLoginCookie(this.session) ? "true" : "false"],
      ["verifyFp", this.session.verifyFp ?? ""],
      ["webcast_language", "en"],
    ];
    if (options.query) {
      for (const [key, raw] of Object.entries(options.query)) {
        if (raw === undefined || raw === null) continue;
        const value = String(raw);
        const index = pairs.findIndex(([existing]) => existing === key);
        if (index >= 0) pairs[index] = [key, value];
        else pairs.push([key, value]);
      }
    }
    return pairs;
  }

  /** Calls a signed TikTok web API endpoint as the signed-in user. */
  async requestPath(method: HttpMethod, path: string, options: TiktokRequestOptions = {}): Promise<ToolResult> {
    if (!isSafeApiPath(path)) return this.fail(`Invalid TikTok API path: ${path}`);
    await this.ensureContext();

    const host = options.host ?? "www.tiktok.com";
    const base = HOSTS[host];
    if (!base) return this.fail(`Unsupported TikTok host: ${host}`);

    const pairs = options.bare ? [] : this.commonPairs(options);
    if (options.bare && options.query) {
      for (const [key, raw] of Object.entries(options.query)) {
        if (raw === undefined || raw === null) continue;
        pairs.push([key, String(raw)]);
      }
    } else if (options.query) {
      // In bare mode handled above; in normal mode commonPairs merged the query already.
    }

    let bodyText: string | undefined;
    let contentType: string | undefined;
    if (options.body !== undefined) {
      if (typeof options.body === "string") {
        bodyText = options.body;
        contentType = options.form ? "application/x-www-form-urlencoded" : "application/json";
      } else {
        bodyText = JSON.stringify(options.body);
        contentType = "application/json";
      }
    } else if (method !== "GET") {
      bodyText = "";
      contentType = "application/x-www-form-urlencoded";
    }

    const query =
      options.sign === false
        ? encodeQuery(pairs)
        : signRequest(pairs, {
            userAgent: TIKTOK_UA,
            msToken: this.session.cookies.msToken ?? "",
            body: bodyText ?? "",
            envCode: options.envCode ?? 65,
            ubCode: options.ubCode ?? 8,
            page: options.page ?? "www.tiktok.com/",
          }).query;
    const url = `${base}${path}${query ? `?${query}` : ""}`;

    const headers: Record<string, string> = {
      "User-Agent": TIKTOK_UA,
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "en-US,en;q=0.9",
      Referer: options.referer ?? `${TIKTOK_ORIGIN}/`,
      Origin: TIKTOK_ORIGIN,
      "sec-ch-ua": TIKTOK_SEC_CH_UA,
      "sec-ch-ua-mobile": "?0",
      "sec-ch-ua-platform": '"macOS"',
      "sec-fetch-dest": "empty",
      "sec-fetch-mode": "cors",
      "sec-fetch-site": "same-origin",
      Priority: "u=1, i",
      ...(Object.keys(this.session.cookies).length ? { Cookie: cookieHeader(this.session.cookies) } : {}),
    };
    if (contentType) headers["Content-Type"] = contentType;
    const csrf = this.session.csrfToken || this.session.cookies.tt_csrf_token;
    if (csrf) {
      if (method !== "GET") headers["tt-csrf-token"] = csrf;
      headers["x-secsdk-csrf-token"] = csrf;
    }
    if (method !== "GET") {
      Object.assign(headers, await ticketGuardHeaders(this.session.ticketGuard, path));
    }
    Object.assign(headers, options.headers ?? {});

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        body: bodyText,
        signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
      });
    } catch (error) {
      return this.fail(`Could not reach TikTok: ${errorText(error)}`);
    }
    absorbSetCookies(response.headers, this.session.cookies);

    const text = await response.text();
    const logId = response.headers.get("x-tt-logid") ?? "";
    const guard = response.headers.get("tt-ticket-guard-result");
    if (response.status === 401 || response.status === 403) {
      return this.fail(
        `TikTok rejected the request (HTTP ${response.status}). The TikTok session has expired or was signed out, so you are signed out. Sign in to TikTok again in the MCP client (Claude Code: /mcp).${text ? ` TikTok said: ${text.slice(0, 300)}` : ""}`,
      );
    }
    if (response.status === 429) {
      return this.fail(
        `TikTok rate limit hit (HTTP 429). Wait a minute before trying again.${text ? ` Response: ${text.slice(0, 300)}` : ""}`,
      );
    }
    if (!response.ok) {
      return this.fail(
        `TikTok API error (HTTP ${response.status}${logId ? `, log ${logId}` : ""}): ${text.slice(0, 500) || response.statusText}`,
      );
    }
    if (!text) {
      if (options.allowEmpty) return { ok: true, data: null };
      return this.fail(
        `TikTok returned an empty response${guard ? ` (tt-ticket-guard-result: ${guard})` : ""}${logId ? ` (log ${logId})` : ""}. ` +
          "The session may be blocked, the cookies may have expired, or this write needs a ticket-guard key. Try signing in again with the QR code.",
      );
    }

    let data: unknown;
    if (text.trimStart().startsWith("{") || text.trimStart().startsWith("[")) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    } else {
      data = text;
    }

    if (data && typeof data === "object" && !Array.isArray(data)) {
      const record = data as Record<string, unknown>;
      const rawStatus = record.status_code ?? record.statusCode;
      const statusCode =
        typeof rawStatus === "number"
          ? rawStatus
          : typeof rawStatus === "string" && rawStatus.trim() !== "" && !Number.isNaN(Number(rawStatus))
            ? Number(rawStatus)
            : undefined;
      if (statusCode !== undefined && statusCode !== 0) {
        const message = record.status_msg ?? record.statusMessage ?? record.message ?? "";
        return this.fail(
          `TikTok rejected ${path} (status ${statusCode}${message ? `: ${String(message)}` : ""}${logId ? `, log ${logId}` : ""}).` +
            (guard ? ` Ticket-guard result: ${guard}.` : ""),
        );
      }
    }
    return { ok: true, data };
  }

  /** Raw escape hatch used by tiktok_api_request. */
  async api(method: HttpMethod, path: string, options: Omit<TiktokRequestOptions, "method"> = {}): Promise<ToolResult> {
    return this.requestPath(method, path, options);
  }

  async getAccountInfo(): Promise<ToolResult> {
    const info = await fetchAccountInfo(this.session.cookies, this.fetchImpl);
    if (!info) {
      return this.fail("TikTok did not recognise the session, so you are signed out. Sign in again in the MCP client (Claude Code: /mcp).");
    }
    this.session.userId = info.userId || this.session.userId;
    this.session.username = info.username || this.session.username;
    this.session.displayName = info.name;
    this.session.avatar = info.avatar || this.session.avatar;
    return { ok: true, data: info };
  }

  private async fetchProfileInfo(uniqueId: string): Promise<Record<string, unknown> | null> {
    try {
      const response = await this.fetchImpl(`${TIKTOK_ORIGIN}/@${encodeURIComponent(uniqueId)}`, {
        headers: {
          "User-Agent": TIKTOK_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          ...(Object.keys(this.session.cookies).length ? { Cookie: cookieHeader(this.session.cookies) } : {}),
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      absorbSetCookies(response.headers, this.session.cookies);
      if (!response.ok) return null;
      const parsed = parseRehydration(await response.text());
      const scope = parsed?.__DEFAULT_SCOPE__ as Record<string, unknown> | undefined;
      const detail = scope?.["webapp.user-detail"] as Record<string, unknown> | undefined;
      const userInfo = detail?.userInfo as Record<string, unknown> | undefined;
      if (!userInfo || typeof userInfo !== "object") return null;
      const user = userInfo.user as Record<string, unknown> | undefined;
      if (user) {
        if (typeof user.uniqueId === "string") this.session.username = user.uniqueId;
        if (typeof user.id === "string") this.session.userId = user.id;
        if (typeof user.secUid === "string") this.session.secUid = user.secUid;
        if (typeof user.nickname === "string") this.session.displayName = user.nickname;
        if (typeof user.avatarLarger === "string") this.session.avatar = user.avatarLarger;
      }
      return userInfo;
    } catch {
      return null;
    }
  }

  private async ensureIdentity(): Promise<{ username: string; userId: string; secUid: string } | null> {
    if (!this.session.username || !this.session.secUid) {
      if (!this.session.username || !this.session.userId) {
        const info = await fetchAccountInfo(this.session.cookies, this.fetchImpl);
        if (info) {
          this.session.username = info.username || this.session.username;
          this.session.userId = info.userId || this.session.userId;
          this.session.displayName = info.name;
          this.session.avatar = info.avatar || this.session.avatar;
        }
      }
      if (this.session.username) await this.fetchProfileInfo(this.session.username);
    }
    if (!this.session.username) return null;
    return {
      username: this.session.username,
      userId: this.session.userId ?? "",
      secUid: this.session.secUid ?? "",
    };
  }

  async getProfile(): Promise<ToolResult> {
    const identity = await this.ensureIdentity();
    if (!identity) return this.fail("Could not resolve your TikTok account. Sign in again in the MCP client.");
    const userInfo = await this.fetchProfileInfo(identity.username);
    if (!userInfo) return this.fail("TikTok did not return the profile page. Try again later.");
    return { ok: true, data: userInfo };
  }

  async getUser(username: string): Promise<ToolResult> {
    const uniqueId = stripAt(username);
    if (!uniqueId) return this.fail("Missing TikTok username.");
    if (uniqueId === this.session.username) {
      const identity = await this.ensureIdentity();
      if (!identity) return this.fail("Could not resolve that profile.");
      const userInfo = await this.fetchProfileInfo(identity.username);
      if (!userInfo) return this.fail("TikTok did not return the profile page. Try again later.");
      return { ok: true, data: userInfo };
    }
    const userInfo = await this.fetchProfileInfo(uniqueId);
    if (!userInfo) return this.fail(`TikTok did not return the profile of @${uniqueId}. Check the username.`);
    return { ok: true, data: userInfo };
  }

  async getVideo(itemId: string): Promise<ToolResult> {
    const result = await this.requestPath("GET", "/api/item/detail/", {
      query: { itemId },
      fromPage: "video",
      referer: `${TIKTOK_ORIGIN}/@tiktok/video/${itemId}`,
      envCode: 65,
      ubCode: 8,
    });
    if (!result.ok) return result;
    const data = result.data as { itemInfo?: { itemStruct?: unknown } } | null;
    return { ok: true, data: data?.itemInfo?.itemStruct ?? data };
  }

  async getVideos(videoIds: string[]): Promise<ToolResult> {
    const items: unknown[] = [];
    for (const id of videoIds) {
      const result = await this.getVideo(id);
      if (!result.ok) return result;
      items.push(result.data);
    }
    return { ok: true, data: { items } };
  }

  async getTranscript(itemId: string): Promise<ToolResult> {
    const detail = await this.getVideo(itemId);
    if (!detail.ok) return detail;
    const item = detail.data as {
      video?: {
        subtitleInfos?: Array<{
          Format?: string;
          LanguageCodeName?: string;
          Source?: string;
          Url?: string;
        }>;
      };
    } | null;
    const subtitles = item?.video?.subtitleInfos ?? [];
    const chosen =
      subtitles.find((entry) => entry.Format === "webvtt" && typeof entry.Url === "string") ?? subtitles[0];
    if (!chosen?.Url) {
      return this.fail("This video has no captions or transcript available.");
    }
    let response: Response;
    try {
      response = await this.fetchImpl(chosen.Url, {
        headers: { "User-Agent": TIKTOK_UA, Accept: "text/vtt,text/plain,*/*" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      return this.fail(`Could not download the transcript: ${errorText(error)}`);
    }
    if (!response.ok) return this.fail(`TikTok answered HTTP ${response.status} for the transcript.`);
    const body = await response.text();
    const isVtt = /(?:^|\n)WEBVTT/i.test(body) || (chosen.Format ?? "").includes("vtt");
    return {
      ok: true,
      data: {
        video_id: itemId,
        language: chosen.LanguageCodeName ?? "",
        source: chosen.Source ?? "",
        text: isVtt ? extractVttText(body) : body.trim(),
      },
    };
  }

  async listVideos(options: {
    secUid?: string;
    username?: string;
    cursor?: number | string;
    maxCount?: number;
  } = {}): Promise<ToolResult> {
    let secUid = options.secUid;
    let username = options.username ? stripAt(options.username) : undefined;
    if (!secUid) {
      if (username && username !== this.session.username) {
        const userInfo = await this.fetchProfileInfo(username);
        const user = (userInfo?.user ?? {}) as Record<string, unknown>;
        if (typeof user.secUid === "string") secUid = user.secUid;
      } else {
        const identity = await this.ensureIdentity();
        if (identity) {
          secUid = identity.secUid;
          username = username ?? identity.username;
        }
      }
    }
    if (!secUid) return this.fail("Could not resolve the user's secUid. Pass secUid or a valid username.");
    const referer = username ? `${TIKTOK_ORIGIN}/@${username}` : `${TIKTOK_ORIGIN}/`;
    return this.requestPath("GET", "/api/post/item_list/", {
      query: {
        secUid,
        count: String(Math.min(Math.max(options.maxCount ?? 16, 1), 35)),
        cursor: String(options.cursor ?? 0),
        coverFormat: "2",
        language: "en-GB",
        needPinnedItemIds: "true",
        post_item_list_request_type: "0",
        video_encoding: "dash",
      },
      fromPage: "user",
      referer,
      envCode: 64,
      ubCode: 8,
      page: username ? `www.tiktok.com/@${username}` : "www.tiktok.com/",
    });
  }

  async listOwnVideos(options: { cursor?: number | string; maxCount?: number } = {}): Promise<ToolResult> {
    return this.listVideos({ cursor: options.cursor, maxCount: options.maxCount });
  }

  async getComments(options: {
    awemeId: string;
    cursor?: number;
    count?: number;
    referer?: string;
  }): Promise<ToolResult> {
    return this.requestPath("GET", "/api/comment/list/", {
      query: {
        aweme_id: options.awemeId,
        count: String(Math.min(Math.max(options.count ?? 20, 1), 50)),
        current_region: this.session.region || "US",
        cursor: String(options.cursor ?? 0),
        enter_from: "tiktok_web",
        fromWeb: "1",
        is_non_personalized: "false",
      },
      fromPage: "video",
      referer: options.referer ?? `${TIKTOK_ORIGIN}/@tiktok/video/${options.awemeId}`,
      envCode: 65,
      ubCode: 4,
    });
  }

  async getFeed(options: { type?: "foryou" | "following"; cursor?: number; count?: number } = {}): Promise<ToolResult> {
    const type = options.type ?? "foryou";
    if (type === "following") {
      return this.requestPath("GET", "/api/following/item_list/", {
        query: {
          count: String(Math.min(Math.max(options.count ?? 10, 1), 30)),
          cursor: String(options.cursor ?? 0),
          coverFormat: "2",
          video_encoding: "dash",
        },
        fromPage: "fyp",
        envCode: 65,
        ubCode: 8,
      });
    }
    return this.requestPath("GET", "/api/recommend/item_list/", {
      query: {
        count: String(Math.min(Math.max(options.count ?? 10, 1), 30)),
        cursor: String(options.cursor ?? 0),
        coverFormat: "2",
        isNonPersonalized: "false",
        pullType: "1",
        vv_count: "0",
        vv_count_fyp: "0",
        video_encoding: "dash",
        showAds: "true",
        showAboutThisAd: "true",
      },
      fromPage: "fyp",
      envCode: 64,
      ubCode: 8,
    });
  }

  async likeVideo(awemeId: string, liked: boolean): Promise<ToolResult> {
    return this.requestPath("POST", "/api/commit/item/digg/", {
      query: { aweme_id: awemeId, type: liked ? "1" : "0" },
      fromPage: "fyp",
      referer: `${TIKTOK_ORIGIN}/@tiktok/video/${awemeId}`,
      envCode: 65,
      ubCode: 8,
    });
  }

  async favoriteVideo(itemId: string, favorite: boolean, secUid?: string): Promise<ToolResult> {
    let resolvedSecUid = secUid;
    if (!resolvedSecUid) {
      const detail = await this.getVideo(itemId);
      if (!detail.ok) return detail;
      const author = (detail.data as { author?: { secUid?: string } } | null)?.author;
      resolvedSecUid = author?.secUid;
    }
    if (!resolvedSecUid) return this.fail("Could not resolve the video author's secUid.");
    return this.requestPath("POST", "/api/item/collect/", {
      query: { itemId, secUid: resolvedSecUid, action: favorite ? "1" : "2" },
      fromPage: "fyp",
      referer: `${TIKTOK_ORIGIN}/@tiktok/video/${itemId}`,
      envCode: 65,
      ubCode: 8,
    });
  }

  async followUser(
    userId: string,
    secUserId: string,
    follow: boolean,
  ): Promise<ToolResult> {
    return this.requestPath("POST", "/api/commit/follow/user/", {
      query: {
        user_id: userId,
        sec_user_id: secUserId,
        action_type: follow ? "1" : "0",
        channel_id: "0",
        from: "18",
        fromWeb: "1",
        from_pre: "0",
        type: "1",
      },
      fromPage: "fyp",
      envCode: 65,
      ubCode: 8,
    });
  }

  async postComment(awemeId: string, text: string, replyId?: string): Promise<ToolResult> {
    return this.requestPath("POST", "/api/comment/publish/", {
      query: {
        aweme_id: awemeId,
        ...(replyId ? { reply_id: replyId, reply_to_reply_id: "0" } : {}),
        text,
        text_extra: "[]",
      },
      fromPage: "video",
      referer: `${TIKTOK_ORIGIN}/@tiktok/video/${awemeId}`,
      envCode: 65,
      ubCode: 8,
    });
  }

  async deleteComment(awemeId: string, cid: string): Promise<ToolResult> {
    return this.requestPath("POST", "/api/comment/delete/", {
      query: { cid, aweme_id: awemeId },
      fromPage: "fyp",
      envCode: 65,
      ubCode: 8,
    });
  }

  async likeComment(awemeId: string, cid: string, liked: boolean): Promise<ToolResult> {
    return this.requestPath("POST", "/api/comment/digg/", {
      query: { cid, aweme_id: awemeId, digg_type: liked ? "1" : "0" },
      fromPage: "fyp",
      envCode: 65,
      ubCode: 8,
    });
  }

  async deleteVideo(awemeId: string): Promise<ToolResult> {
    return this.requestPath("POST", "/api/aweme/delete/", {
      query: { aweme_id: awemeId },
      fromPage: "profile",
      envCode: 65,
      ubCode: 8,
    });
  }

  async setVideoVisibility(awemeId: string, visibility: "public" | "friends" | "private"): Promise<ToolResult> {
    const type = visibility === "public" ? 0 : visibility === "friends" ? 1 : 2;
    return this.requestPath("POST", "/api/aweme/modify/visibility/", {
      query: { aweme_id: awemeId, type: String(type) },
      fromPage: "profile",
      envCode: 65,
      ubCode: 8,
    });
  }

  async studioVideos(options: { cursor?: number; size?: number } = {}): Promise<ToolResult> {
    await this.ensureContext();
    const region = (this.session.cookies["store-country-code"] || this.session.region || "US").toUpperCase();
    const cursor = Math.max(0, options.cursor ?? 0);
    const size = Math.min(Math.max(options.size ?? 20, 1), 50);
    const csrf = this.session.csrfToken || this.session.cookies.tt_csrf_token || "";
    const result = await this.requestPath("POST", "/tiktok/creator/manage/item_list/v1/", {
      bare: true,
      query: {
        locale: "en",
        aid: "1988",
        priority_region: region,
        region,
        tz_name: "Europe/Budapest",
        app_name: "tiktok_creator_center",
        app_language: "en",
        device_platform: "web_pc",
        channel: "tiktok_web",
        device_id: this.session.deviceId || "",
        os: "mac",
        screen_width: "1728",
        screen_height: "1117",
        browser_language: "en-US",
        browser_platform: "MacIntel",
        browser_name: "Mozilla",
        browser_version: TIKTOK_BROWSER_VERSION,
      },
      body: {
        cursor,
        size,
        query: {
          sort_orders: [{ field_name: "post_time", order: 2 }],
          conditions: [],
          is_recent_posts: false,
        },
      },
      referer: STUDIO_CONTENT_REFERER,
      page: "www.tiktok.com/tiktokstudio/content",
      envCode: 65,
      ubCode: 8,
      headers: {
        "agw-js-conv": "str",
        ...(csrf ? { "tt-csrf-token": csrf } : {}),
      },
    });
    return result;
  }

  /** Uploads and publishes a video through TikTok Creator Studio. */
  async uploadVideo(options: TiktokUploadOptions): Promise<ToolResult> {
    const source = URL.canParse(options.videoUrl) ? new URL(options.videoUrl) : null;
    if (source?.protocol !== "https:") return this.fail("video_url must be a public https link to a video file.");

    let video: Response;
    try {
      video = await this.fetchImpl(source.href, {
        headers: { "Accept-Encoding": "identity" },
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
      });
    } catch (error) {
      return this.fail(`Could not download the video: ${errorText(error)}`);
    }
    const size = Number(video.headers.get("content-length"));
    const type = videoTypeFromResponse(video, source);
    let problem: string | null = null;
    if (!video.ok || !video.body) problem = `The video link answered HTTP ${video.status}.`;
    else if (!type) problem = "The link is not an MP4, MOV or WebM file. It must point to the file itself, not to a page.";
    else if (!size) problem = "The video link does not tell the file size, so it cannot be sent to TikTok.";
    else if (size > MAX_VIDEO_BYTES) problem = "The video is larger than 64 MB.";
    if (problem) {
      await video.body?.cancel();
      return this.fail(problem);
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await video.arrayBuffer());
    } catch (error) {
      return this.fail(`Could not read the video: ${errorText(error)}`);
    }
    if (bytes.length > MAX_VIDEO_BYTES) return this.fail("The video is larger than 64 MB.");

    await this.ensureContext();
    const caption = (options.caption ?? "").slice(0, 2200);
    const visibility = options.visibility ?? "private";
    const visibilityType = visibility === "public" ? 0 : visibility === "friends" ? 1 : 2;
    const scheduleSeconds = options.scheduleSeconds ?? 0;
    if (scheduleSeconds && (scheduleSeconds < 900 || scheduleSeconds > 864_000)) {
      return this.fail("schedule_seconds must be 0 or between 900 and 864000.");
    }

    try {
      // Warm up Studio so the session gets upload-scope cookies.
      for (const pageUrl of [`${TIKTOK_ORIGIN}/tiktokstudio/upload`, `${TIKTOK_ORIGIN}/tiktokstudio`]) {
        try {
          const warm = await this.fetchImpl(pageUrl, {
            headers: {
              "User-Agent": TIKTOK_UA,
              Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
              Cookie: cookieHeader(this.session.cookies),
            },
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          absorbSetCookies(warm.headers, this.session.cookies);
        } catch {
          // not fatal
        }
      }

      const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_";
      const randomFrom = (chars: string, length: number) => {
        const random = crypto.getRandomValues(new Uint8Array(length));
        let out = "";
        for (const byte of random) out += chars[byte % chars.length]!;
        return out;
      };
      const creationId = randomFrom(alphabet, 21);

      // Step 1: empty Studio project.
      let projectId: string | undefined;
      try {
        const created = await this.fetchImpl(
          `${TIKTOK_ORIGIN}/api/v1/web/project/create/?creation_id=${creationId}&type=1&aid=1988`,
          {
            method: "POST",
            headers: {
              "User-Agent": TIKTOK_UA,
              Accept: "application/json",
              Referer: STUDIO_UPLOAD_REFERER,
              Origin: TIKTOK_ORIGIN,
              Cookie: cookieHeader(this.session.cookies),
            },
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
        );
        absorbSetCookies(created.headers, this.session.cookies);
        const json = (await created.json().catch(() => null)) as { project?: { project_id?: string } } | null;
        projectId = json?.project?.project_id;
      } catch {
        // the older project/post flow can still work without this
      }

      // Step 2: Studio upload credentials (AWS SigV4 for VOD).
      const authResult = await this.requestPath("GET", "/api/v1/video/upload/auth/", {
        bare: true,
        query: { aid: "1988" },
        referer: STUDIO_UPLOAD_REFERER,
        page: "www.tiktok.com/tiktokstudio/upload",
        envCode: 65,
        ubCode: 8,
      });
      if (!authResult.ok) return authResult;
      const authData = authResult.data as Record<string, any>;
      const token = authData?.video_token_v5 as
        | { access_key_id?: string; secret_acess_key?: string; session_token?: string; region?: string }
        | undefined;
      if (!token?.access_key_id || !token.secret_acess_key || !token.session_token) {
        return this.fail("TikTok Studio did not return upload credentials. Make sure you are signed in.");
      }
      const awsRegion = token.region || "ap-singapore-1";

      // Step 3: ApplyUploadInner.
      const randomS = randomFrom("abcdefghijklmnopqrstuvwxyz0123456789", 11);
      const applyUrl = `${TIKTOK_ORIGIN}/top/v1?Action=ApplyUploadInner&Version=2020-11-19&SpaceName=tiktok&FileType=video&IsInner=1&FileSize=${bytes.length}&s=${randomS}&device_platform=web&business_tag=tiktok_video_submission_web`;
      const applyHeaders = await signAwsV4({
        method: "GET",
        url: applyUrl,
        service: "vod",
        region: awsRegion,
        accessKeyId: token.access_key_id,
        secretAccessKey: token.secret_acess_key,
        sessionToken: token.session_token,
        headers: { "user-agent": TIKTOK_UA, accept: "application/json" },
      });
      const applied = await this.fetchImpl(applyUrl, {
        headers: { ...applyHeaders, "User-Agent": TIKTOK_UA, Accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const applyJson = (await applied.json().catch(() => null)) as Record<string, any> | null;
      if (!applied.ok || !applyJson) {
        return this.fail(`Studio ApplyUploadInner failed (HTTP ${applied.status}): ${JSON.stringify(applyJson).slice(0, 300)}`);
      }
      const node = applyJson?.Result?.InnerUploadAddress?.UploadNodes?.[0] as Record<string, any> | undefined;
      const store = node?.StoreInfos?.[0] as Record<string, any> | undefined;
      const uploadHost = node?.UploadHost as string | undefined;
      const videoId = (node?.Vid ?? node?.VideoId ?? node?.video_id) as string | undefined;
      if (!node || !store || !uploadHost || !videoId || !store.StoreUri || !store.Auth) {
        return this.fail("Studio ApplyUploadInner did not return an upload target.");
      }

      // Step 4-5: upload chunks to the storage node.
      const chunkSize = 5 * 1024 * 1024;
      const uploadId = crypto.randomUUID();
      const crcs: string[] = [];
      for (let offset = 0, part = 1; offset < bytes.length; offset += chunkSize, part++) {
        const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
        const crc = crc32Hex(chunk);
        crcs.push(crc);
        const chunkUrl = `https://${uploadHost}/${store.StoreUri}?partNumber=${part}&uploadID=${uploadId}&phase=transfer`;
        const uploaded = await this.fetchImpl(chunkUrl, {
          method: "POST",
          headers: {
            Authorization: String(store.Auth),
            "Content-Type": "application/octet-stream",
            "Content-Disposition": 'attachment; filename="undefined"',
            "Content-Crc32": crc,
            "User-Agent": TIKTOK_UA,
          },
          body: new Uint8Array(chunk),
          signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        });
        if (!uploaded.ok) {
          return this.fail(`TikTok upload part ${part} failed (HTTP ${uploaded.status}): ${(await uploaded.text()).slice(0, 200)}`);
        }
      }
      const finishUrl = `https://${uploadHost}/${store.StoreUri}?uploadID=${uploadId}&phase=finish&uploadmode=part`;
      const finished = await this.fetchImpl(finishUrl, {
        method: "POST",
        headers: {
          Authorization: String(store.Auth),
          "Content-Type": "text/plain;charset=UTF-8",
          "User-Agent": TIKTOK_UA,
        },
        body: crcs.map((crc, index) => `${index + 1}:${crc}`).join(","),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!finished.ok) {
        return this.fail(`TikTok upload finish failed (HTTP ${finished.status}): ${(await finished.text()).slice(0, 200)}`);
      }

      // Step 6: CommitUploadInner.
      const commitUrl = `${TIKTOK_ORIGIN}/top/v1?Action=CommitUploadInner&Version=2020-11-19&SpaceName=tiktok`;
      const commitBody = JSON.stringify({ SessionKey: String(node.SessionKey ?? ""), Functions: [{ name: "GetMeta" }] });
      const commitHeaders = await signAwsV4({
        method: "POST",
        url: commitUrl,
        service: "vod",
        region: awsRegion,
        accessKeyId: token.access_key_id,
        secretAccessKey: token.secret_acess_key,
        sessionToken: token.session_token,
        headers: { "user-agent": TIKTOK_UA, "content-type": "text/plain", accept: "application/json" },
        body: commitBody,
      });
      const committed = await this.fetchImpl(commitUrl, {
        method: "POST",
        headers: {
          ...commitHeaders,
          "User-Agent": TIKTOK_UA,
          "Content-Type": "text/plain",
          Accept: "application/json",
        },
        body: commitBody,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!committed.ok) {
        return this.fail(`Studio CommitUploadInner failed (HTTP ${committed.status}): ${(await committed.text()).slice(0, 200)}`);
      }

      // Step 7: publish the project.
      const textExtra: Array<Record<string, unknown>> = [];
      const hashtagRegex = /#([\p{L}\p{N}_]+)/gu;
      for (const match of caption.matchAll(hashtagRegex)) {
        const name = match[1]!;
        const start = match.index ?? 0;
        textExtra.push({ start, end: start + match[0].length, hashtag_name: name, type: 1 });
      }
      const postPayload: Record<string, unknown> = {
        post_common_info: {
          creation_id: creationId,
          enter_post_page_from: 1,
          post_type: 3,
        },
        feature_common_info_list: [
          {
            geofencing_regions: [],
            playlist_name: "",
            playlist_id: "",
            tcm_params: '{"commerce_toggle_info":{}}',
            sound_exemption: 0,
            anchors: [],
            vedit_common_info: { draft: "", video_id: videoId },
            privacy_setting_info: {
              visibility_type: visibilityType,
              allow_duet: options.allowDuet === false ? 0 : 1,
              allow_stitch: options.allowStitch === false ? 0 : 1,
              allow_comment: options.allowComment === false ? 0 : 1,
            },
          },
        ],
        single_post_req_list: [
          {
            batch_index: 0,
            video_id: videoId,
            is_long_video: 0,
            single_post_feature_info: {
              text: caption,
              text_extra: textExtra,
              markup_text: caption,
              music_info: {},
              poster_delay: 0,
            },
          },
        ],
      };
      if (scheduleSeconds > 0) {
        (postPayload.feature_common_info_list as Array<Record<string, unknown>>)[0]!.schedule_time =
          Math.floor(Date.now() / 1000) + scheduleSeconds;
      }
      const published = await this.requestPath("POST", "/tiktok/web/project/post/v1/", {
        bare: true,
        query: {
          app_name: "tiktok_web",
          channel: "tiktok_web",
          device_platform: "web",
          aid: "1988",
        },
        body: postPayload,
        referer: STUDIO_UPLOAD_REFERER,
        page: "www.tiktok.com/tiktokstudio/upload",
        envCode: 65,
        ubCode: 8,
      });
      if (!published.ok) return published;
      return {
        ok: true,
        data: {
          ...(typeof published.data === "object" && published.data ? published.data : { result: published.data }),
          video_id: videoId,
          creation_id: creationId,
          ...(projectId ? { project_id: projectId } : {}),
          visibility,
        },
      };
    } catch (error) {
      return this.fail(`Studio upload failed: ${errorText(error)}`);
    }
  }

  private async dm(): Promise<{ ok: true; dm: TiktokDm } | { ok: false; result: ToolResult }> {
    await this.ensureContext();
    await this.ensureImApi();
    const identity = await this.ensureIdentity();
    const ownId = identity?.userId || this.session.userId;
    if (!identity && !ownId) {
      return { ok: false, result: this.fail("Could not resolve your TikTok user id. Sign in again.") };
    }
    if (!this.session.deviceId) {
      return { ok: false, result: this.fail("Could not resolve your TikTok device id. Sign in again.") };
    }
    return {
      ok: true,
      dm: new TiktokDm({
        session: this.session,
        ownId: ownId || "",
        fetchImpl: this.fetchImpl,
      }),
    };
  }

  async listConversations(cursor = "0"): Promise<ToolResult> {
    const ctx = await this.dm();
    if (!ctx.ok) return ctx.result;
    try {
      return { ok: true, data: await ctx.dm.getConversations(String(cursor)) };
    } catch (error) {
      return this.fail(errorText(error));
    }
  }

  async getMessages(
    conversationId: string,
    conversationShortId: string,
    options: { limit?: number; before?: string } = {},
  ): Promise<ToolResult> {
    const ctx = await this.dm();
    if (!ctx.ok) return ctx.result;
    try {
      return { ok: true, data: await ctx.dm.getMessages(conversationId, conversationShortId, options) };
    } catch (error) {
      return this.fail(errorText(error));
    }
  }

  async sendMessage(conversationId: string, conversationShortId: string, text: string): Promise<ToolResult> {
    const ctx = await this.dm();
    if (!ctx.ok) return ctx.result;
    try {
      return { ok: true, data: await ctx.dm.sendMessage(conversationId, conversationShortId, text) };
    } catch (error) {
      return this.fail(errorText(error));
    }
  }

  async reactToMessageById(
    conversationId: string,
    conversationShortId: string,
    serverMessageId: string,
    emoji: string | null,
    index?: string,
  ): Promise<ToolResult> {
    const ctx = await this.dm();
    if (!ctx.ok) return ctx.result;
    try {
      let messages: DmMessage[];
      if (index !== undefined) {
        const before = (BigInt(index) + 1n).toString();
        const page = await ctx.dm.getMessages(conversationId, conversationShortId, { limit: 1, before });
        messages = page.messages;
      } else {
        const page = await ctx.dm.getMessages(conversationId, conversationShortId, { limit: 50 });
        messages = page.messages;
      }
      const message = messages.find((entry) => entry.serverMessageId === serverMessageId);
      if (!message) {
        return this.fail(
          index !== undefined
            ? "Message not found at that index in the conversation."
            : "Message not found in the latest 50 messages of that conversation. Pass index from tiktok_get_messages to react to an older message.",
        );
      }
      return { ok: true, data: await ctx.dm.setReaction(message, emoji) };
    } catch (error) {
      return this.fail(errorText(error));
    }
  }

  async markConversationRead(conversationId: string, conversationShortId: string, index: string): Promise<ToolResult> {
    const ctx = await this.dm();
    if (!ctx.ok) return ctx.result;
    try {
      return { ok: true, data: await ctx.dm.markRead(conversationId, conversationShortId, index) };
    } catch (error) {
      return this.fail(errorText(error));
    }
  }

  async reactToMessage(
    message: {
      conversationId: string;
      conversationShortId: string;
      serverMessageId: string;
      clientMessageId?: string;
      reactions: Array<{ emoji: string; userIds: string[] }>;
    },
    emoji: string | null,
  ): Promise<ToolResult> {
    const ctx = await this.dm();
    if (!ctx.ok) return ctx.result;
    try {
      return { ok: true, data: await ctx.dm.setReaction(message, emoji) };
    } catch (error) {
      return this.fail(errorText(error));
    }
  }

  async getUsers(uids: string[]): Promise<ToolResult> {
    const ctx = await this.dm();
    if (!ctx.ok) return ctx.result;
    try {
      return { ok: true, data: await ctx.dm.getUsers(uids) };
    } catch (error) {
      return this.fail(errorText(error));
    }
  }

  /** Credential summary for tiktok_whoami-like tools. */
  getSessionSummary(): Record<string, unknown> {
    return {
      ...accountFromSession(this.session),
      deviceId: this.session.deviceId,
      region: this.session.region,
      loggedIn: hasLoginCookie(this.session),
      cookieNames: Object.keys(this.session.cookies),
    };
  }

  /** Serialized session after cookie rotation, if the caller needs it. */
  exportSession(): string {
    return serializeSession(this.session);
  }
}

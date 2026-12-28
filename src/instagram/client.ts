import { redactToken, toolError } from "../auth";
import type { ToolResult } from "../mcp/service";
import {
  INSTAGRAM_MOBILE_ORIGIN,
  INSTAGRAM_ORIGIN,
  absorbSetCookies,
  accountFromSession,
  errorText,
  hasLoginCookie,
  instagramApiHeaders,
  parseSession,
  randomUuid,
  serializeSession,
  type InstagramSession,
} from "./session";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type QueryValue = string | number | boolean | undefined | null;
export type InstagramHost = "www.instagram.com" | "i.instagram.com";

const HOSTS: Record<InstagramHost, string> = {
  "www.instagram.com": INSTAGRAM_ORIGIN,
  "i.instagram.com": INSTAGRAM_MOBILE_ORIGIN,
};

const TIMEOUT_MS = 30_000;

export interface InstagramRequestOptions {
  method?: HttpMethod;
  query?: Record<string, QueryValue>;
  body?: unknown;
  /** Send the body as JSON instead of form-urlencoded. */
  json?: boolean;
  referer?: string;
  host?: InstagramHost;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

function isSafeApiPath(path: string): boolean {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return false;
  if (path.includes("://") || path.includes("\\") || /\s/.test(path)) return false;
  return /^[A-Za-z0-9@._~!$&'()*+,;=:%/-]+$/.test(path);
}

function stripAt(value: string): string {
  return value.trim().replace(/^@+/, "");
}

const SHORTCODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Accepts a numeric media id, an Instagram shortcode, or a post/reel URL and returns the numeric id. */
export function normalizeMediaId(value: string): string {
  let cleaned = value.trim();
  const urlMatch = /\/(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/.exec(cleaned);
  if (urlMatch?.[1]) cleaned = urlMatch[1];
  if (/^\d+$/.test(cleaned)) return cleaned;
  if (!/^[A-Za-z0-9_-]{4,}$/.test(cleaned)) return cleaned;
  let id = 0n;
  for (const char of cleaned) {
    const digit = SHORTCODE_ALPHABET.indexOf(char);
    if (digit < 0) return cleaned;
    id = id * 64n + BigInt(digit);
  }
  return id.toString();
}

function clamp(value: number | undefined, fallback: number, min: number, max: number): number {
  return Math.min(Math.max(Math.round(value ?? fallback), min), max);
}

function buildQuery(query?: Record<string, QueryValue>): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

function formString(body: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "object") params.set(key, JSON.stringify(value));
    else params.set(key, String(value));
  }
  return params.toString();
}

function extractProfileUser(data: unknown): Record<string, unknown> | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const nested = record.data as Record<string, unknown> | undefined;
  const user = nested?.user ?? record.user;
  if (user && typeof user === "object" && !Array.isArray(user)) return user as Record<string, unknown>;
  if (typeof record.username === "string") return record;
  return null;
}

/** Client for Instagram's unofficial web API. The credential lives only as long as this instance. */
export class InstagramClient {
  private session: InstagramSession;
  private readonly fetchImpl: typeof fetch;
  private readonly secrets: string[];
  private readonly userIdCache = new Map<string, string>();

  constructor(
    private readonly credential: string,
    fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ) {
    this.session = parseSession(credential);
    this.fetchImpl = fetchImpl;
    this.secrets = [credential, ...Object.values(this.session.cookies)].filter(
      (value) => typeof value === "string" && value.length > 4,
    );
  }

  private redact(text: string): string {
    let output = text;
    for (const secret of this.secrets) output = redactToken(output, secret);
    return output;
  }

  private fail(text: string): ToolResult {
    return { ok: false, result: toolError(this.redact(text)) };
  }

  private csrf(): string {
    return this.session.csrfToken || this.session.cookies.csrftoken || "";
  }

  /** Calls an Instagram web API endpoint as the signed-in user. */
  async requestPath(method: HttpMethod, path: string, options: InstagramRequestOptions = {}): Promise<ToolResult> {
    if (!isSafeApiPath(path)) return this.fail(`Invalid Instagram API path: ${path}`);

    const host = options.host ?? "www.instagram.com";
    const base = HOSTS[host];
    if (!base) return this.fail(`Unsupported Instagram host: ${host}`);
    const url = `${base}${path}${buildQuery(options.query)}`;

    let bodyText: string | undefined;
    let contentType: string | undefined;
    if (options.body !== undefined) {
      if (typeof options.body === "string") {
        bodyText = options.body;
        contentType = options.json ? "application/json" : "application/x-www-form-urlencoded";
      } else if (options.json) {
        bodyText = JSON.stringify(options.body);
        contentType = "application/json";
      } else if (options.body && typeof options.body === "object" && !Array.isArray(options.body)) {
        const fields: Record<string, unknown> = { ...(options.body as Record<string, unknown>) };
        const params = new URLSearchParams(formString(fields));
        bodyText = params.toString();
        contentType = "application/x-www-form-urlencoded";
      } else {
        bodyText = JSON.stringify(options.body);
        contentType = "application/json";
      }
    }
    if (method !== "GET" && contentType === "application/x-www-form-urlencoded") {
      const params = new URLSearchParams(bodyText ?? "");
      if (!params.has("_csrftoken") && this.csrf()) params.set("_csrftoken", this.csrf());
      if (!params.has("_uid") && this.session.cookies.ds_user_id) params.set("_uid", this.session.cookies.ds_user_id);
      if (!params.has("_uuid")) params.set("_uuid", randomUuid());
      bodyText = params.toString();
    } else if (method !== "GET" && bodyText === undefined) {
      const params = new URLSearchParams();
      if (this.csrf()) params.set("_csrftoken", this.csrf());
      if (this.session.cookies.ds_user_id) params.set("_uid", this.session.cookies.ds_user_id);
      params.set("_uuid", randomUuid());
      bodyText = params.toString();
      contentType = "application/x-www-form-urlencoded";
    }

    const headers = instagramApiHeaders(this.session.cookies, {
      csrfToken: this.csrf(),
      mobile: host === "i.instagram.com",
      referer: options.referer,
      xhr: true,
    });
    if (contentType) headers["Content-Type"] = contentType;
    if (method !== "GET" && this.session.rolloutHash) {
      headers["X-Instagram-AJAX"] = this.session.rolloutHash;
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
      return this.fail(`Could not reach Instagram: ${errorText(error)}`);
    }
    absorbSetCookies(response.headers, this.session.cookies);
    if (this.session.cookies.csrftoken) this.session.csrfToken = this.session.cookies.csrftoken;

    const text = await response.text();
    if (response.status === 401 || response.status === 403) {
      return this.fail(
        `Instagram rejected the request (HTTP ${response.status}). The Instagram session has expired or was signed out, so you are signed out. Sign in to Instagram again in the MCP client (Claude Code: /mcp).${text ? ` Instagram said: ${text.slice(0, 300)}` : ""}`,
      );
    }
    if (response.status === 429) {
      return this.fail(
        `Instagram rate limit hit (HTTP 429). Instagram allows only a handful of reads a minute from one address; wait a few minutes before trying again.${text ? ` Response: ${text.slice(0, 300)}` : ""}`,
      );
    }
    if (!response.ok) {
      return this.fail(
        `Instagram API error (HTTP ${response.status}): ${text.slice(0, 500) || response.statusText}`,
      );
    }
    if (!text) return { ok: true, data: null };

    const trimmed = text.trimStart();
    let data: unknown;
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    } else if (trimmed.startsWith("<")) {
      if (/accounts\/login|loginForm|loginPage|Log in to Instagram/i.test(text)) {
        return this.fail(
          "Instagram returned a login page instead of API data. The session has expired or was signed out. Sign in again in the MCP client (Claude Code: /mcp).",
        );
      }
      return this.fail(
        "Instagram returned an HTML page instead of API data. The endpoint may have moved; try instagram_api_request or sign in again.",
      );
    } else {
      data = text;
    }

    if (data && typeof data === "object" && !Array.isArray(data)) {
      const record = data as Record<string, unknown>;
      const failMessage =
        typeof record.message === "string"
          ? record.message
          : typeof record.error === "string"
            ? record.error
            : "";
      if (
        record.status === "fail" ||
        record.authenticated === false ||
        record.require_login === true
      ) {
        return this.fail(
          `Instagram rejected ${path}${failMessage ? `: ${failMessage}` : ""}.${record.require_login ? " The session may have expired; sign in again if this continues." : ""}`,
        );
      }
    }
    return { ok: true, data };
  }

  /** Raw escape hatch used by instagram_api_request. */
  async api(
    method: HttpMethod,
    path: string,
    options: Omit<InstagramRequestOptions, "method"> = {},
  ): Promise<ToolResult> {
    return this.requestPath(method, path, { ...options, method });
  }

  private updateFromCurrentUser(data: unknown): Record<string, unknown> | null {
    const record = data as Record<string, unknown> | null;
    const user =
      record?.user && typeof record.user === "object" && !Array.isArray(record.user)
        ? (record.user as Record<string, unknown>)
        : record && typeof record.username === "string"
          ? record
          : null;
    if (!user) return null;
    const pk = user.pk ?? user.pk_id ?? user.id;
    if (pk !== undefined && pk !== null && String(pk)) this.session.userId = String(pk);
    if (typeof user.username === "string" && user.username) this.session.username = user.username;
    if (typeof user.full_name === "string" && user.full_name) this.session.displayName = user.full_name;
    const avatar = user.profile_pic_url_hd ?? user.profile_pic_url;
    if (typeof avatar === "string" && avatar) this.session.avatar = avatar;
    return user;
  }

  private async fetchCurrentUser(): Promise<{ result: ToolResult; user: Record<string, unknown> | null }> {
    const result = await this.requestPath("GET", "/api/v1/accounts/current_user/", {
      query: { edit: "true" },
      referer: `${INSTAGRAM_ORIGIN}/`,
    });
    if (!result.ok) return { result, user: null };
    const user = this.updateFromCurrentUser(result.data);
    return { result, user };
  }

  private async ensureIdentity(): Promise<{ userId: string; username: string } | null> {
    if (this.session.username && (this.session.userId || this.session.cookies.ds_user_id)) {
      this.session.userId ||= this.session.cookies.ds_user_id;
      return { userId: this.session.userId || "", username: this.session.username };
    }
    const { user } = await this.fetchCurrentUser();
    if (!user) return null;
    if (!this.session.username) return null;
    return { userId: this.session.userId || this.session.cookies.ds_user_id || "", username: this.session.username };
  }

  private async resolveUserId(input: { username?: string; userId?: string }): Promise<{ id: string } | { error: string }> {
    const rawUserId = input.userId?.trim();
    if (rawUserId) return { id: rawUserId };
    const username = input.username ? stripAt(input.username) : "";
    if (!username) {
      const identity = await this.ensureIdentity();
      if (!identity?.userId) return { error: "Could not resolve your Instagram user id. Sign in again." };
      return { id: identity.userId };
    }
    if (username === this.session.username && (this.session.userId || this.session.cookies.ds_user_id)) {
      return { id: this.session.userId || this.session.cookies.ds_user_id! };
    }
    const cached = this.userIdCache.get(username.toLowerCase());
    if (cached) return { id: cached };
    const result = await this.requestPath("GET", "/api/v1/users/web_profile_info/", {
      query: { username },
      referer: `${INSTAGRAM_ORIGIN}/${encodeURIComponent(username)}/`,
    });
    if (!result.ok) return { error: this.redact(result.result.content[0]?.text ?? "Could not look up that Instagram username.") };
    const user = extractProfileUser(result.data);
    const id = user?.id ?? user?.pk ?? user?.pk_id;
    if (id === undefined || id === null || !String(id)) {
      return { error: `Instagram did not return a user id for @${username}. Check the username.` };
    }
    this.userIdCache.set(username.toLowerCase(), String(id));
    return { id: String(id) };
  }

  async getProfile(): Promise<ToolResult> {
    const { result, user } = await this.fetchCurrentUser();
    if (!result.ok) return result;
    return { ok: true, data: user ?? result.data };
  }

  async getUser(username: string): Promise<ToolResult> {
    const cleaned = stripAt(username);
    if (!cleaned) return this.fail("Missing Instagram username.");
    const result = await this.requestPath("GET", "/api/v1/users/web_profile_info/", {
      query: { username: cleaned },
      referer: `${INSTAGRAM_ORIGIN}/${encodeURIComponent(cleaned)}/`,
    });
    if (!result.ok) return result;
    const user = extractProfileUser(result.data);
    return { ok: true, data: user ?? result.data };
  }

  async searchUsers(query: string, count = 30): Promise<ToolResult> {
    const q = query.trim();
    if (!q) return this.fail("Missing search query.");
    return this.requestPath("GET", "/api/v1/users/search/", {
      query: { q, count: String(clamp(count, 30, 1, 50)) },
      referer: `${INSTAGRAM_ORIGIN}/explore/search/keyword/?q=${encodeURIComponent(q)}`,
    });
  }

  async getHashtag(tag: string): Promise<ToolResult> {
    const cleaned = tag.trim().replace(/^#+/, "");
    if (!cleaned) return this.fail("Missing hashtag.");
    return this.requestPath("GET", "/api/v1/tags/web_info/", {
      query: { tag_name: cleaned },
      referer: `${INSTAGRAM_ORIGIN}/explore/tags/${encodeURIComponent(cleaned)}/`,
    });
  }

  async listUserMedia(options: {
    username?: string;
    userId?: string;
    count?: number;
    maxId?: string;
  } = {}): Promise<ToolResult> {
    const resolved = await this.resolveUserId(options);
    if ("error" in resolved) return this.fail(resolved.error);
    return this.requestPath("GET", `/api/v1/feed/user/${encodeURIComponent(resolved.id)}/`, {
      query: {
        count: String(clamp(options.count, 12, 1, 50)),
        ...(options.maxId ? { max_id: options.maxId } : {}),
      },
      referer: options.username ? `${INSTAGRAM_ORIGIN}/${encodeURIComponent(stripAt(options.username))}/` : undefined,
    });
  }

  async listUserReels(options: {
    username?: string;
    userId?: string;
    count?: number;
    maxId?: string;
  } = {}): Promise<ToolResult> {
    const resolved = await this.resolveUserId(options);
    if ("error" in resolved) return this.fail(resolved.error);
    return this.requestPath("POST", "/api/v1/clips/user/", {
      body: {
        target_user_id: resolved.id,
        page_size: String(clamp(options.count, 12, 1, 50)),
        ...(options.maxId ? { max_id: options.maxId } : {}),
      },
      referer: options.username ? `${INSTAGRAM_ORIGIN}/${encodeURIComponent(stripAt(options.username))}/reels/` : undefined,
    });
  }

  async getMedia(mediaId: string): Promise<ToolResult> {
    const id = normalizeMediaId(mediaId);
    if (!id) return this.fail("Missing Instagram media id.");
    return this.requestPath("GET", `/api/v1/media/${encodeURIComponent(id)}/info/`, {
      referer: `${INSTAGRAM_ORIGIN}/p/${encodeURIComponent(id)}/`,
    });
  }

  async getFeed(options: { count?: number; maxId?: string } = {}): Promise<ToolResult> {
    const timezoneOffset = String(-new Date().getTimezoneOffset() * 60);
    return this.requestPath("POST", "/api/v1/feed/timeline/", {
      body: {
        reason: options.maxId ? "pagination" : "cold_start_fetch",
        timezone_offset: timezoneOffset,
        count: String(clamp(options.count, 12, 1, 50)),
        ...(options.maxId ? { max_id: options.maxId } : {}),
      },
      referer: `${INSTAGRAM_ORIGIN}/`,
    });
  }

  async listStories(options: { username?: string; userId?: string } = {}): Promise<ToolResult> {
    const resolved = await this.resolveUserId(options);
    if ("error" in resolved) return this.fail(resolved.error);
    return this.requestPath("GET", "/api/v1/feed/reels_media/", {
      query: { reel_ids: resolved.id },
      referer: options.username
        ? `${INSTAGRAM_ORIGIN}/stories/${encodeURIComponent(stripAt(options.username))}/`
        : `${INSTAGRAM_ORIGIN}/`,
    });
  }

  async likeMedia(mediaId: string, liked: boolean): Promise<ToolResult> {
    const id = normalizeMediaId(mediaId);
    if (!id) return this.fail("Missing Instagram media id.");
    return this.requestPath("POST", `/api/v1/web/likes/${encodeURIComponent(id)}/${liked ? "like" : "unlike"}/`, {
      referer: `${INSTAGRAM_ORIGIN}/p/${encodeURIComponent(id)}/`,
    });
  }

  async saveMedia(mediaId: string, save: boolean): Promise<ToolResult> {
    const id = normalizeMediaId(mediaId);
    if (!id) return this.fail("Missing Instagram media id.");
    return this.requestPath("POST", `/api/v1/web/save/${encodeURIComponent(id)}/${save ? "save" : "unsave"}/`, {
      referer: `${INSTAGRAM_ORIGIN}/p/${encodeURIComponent(id)}/`,
    });
  }

  async followUser(options: { username?: string; userId?: string; follow: boolean }): Promise<ToolResult> {
    if (!options.username?.trim() && !options.userId?.trim()) {
      return this.fail("Pass the Instagram username or user_id of the account to follow or unfollow.");
    }
    const resolved = await this.resolveUserId(options);
    if ("error" in resolved) return this.fail(resolved.error);
    return this.requestPath(
      "POST",
      `/api/v1/web/friendships/${encodeURIComponent(resolved.id)}/${options.follow ? "follow" : "unfollow"}/`,
      {
        referer: options.username
          ? `${INSTAGRAM_ORIGIN}/${encodeURIComponent(stripAt(options.username))}/`
          : `${INSTAGRAM_ORIGIN}/`,
      },
    );
  }

  async listFollowers(options: {
    username?: string;
    userId?: string;
    count?: number;
    maxId?: string;
  } = {}): Promise<ToolResult> {
    const resolved = await this.resolveUserId(options);
    if ("error" in resolved) return this.fail(resolved.error);
    return this.requestPath("GET", `/api/v1/friendships/${encodeURIComponent(resolved.id)}/followers/`, {
      query: {
        count: String(clamp(options.count, 24, 1, 50)),
        ...(options.maxId ? { max_id: options.maxId } : {}),
      },
      referer: options.username
        ? `${INSTAGRAM_ORIGIN}/${encodeURIComponent(stripAt(options.username))}/followers/`
        : undefined,
    });
  }

  async listFollowing(options: {
    username?: string;
    userId?: string;
    count?: number;
    maxId?: string;
  } = {}): Promise<ToolResult> {
    const resolved = await this.resolveUserId(options);
    if ("error" in resolved) return this.fail(resolved.error);
    return this.requestPath("GET", `/api/v1/friendships/${encodeURIComponent(resolved.id)}/following/`, {
      query: {
        count: String(clamp(options.count, 24, 1, 50)),
        ...(options.maxId ? { max_id: options.maxId } : {}),
      },
      referer: options.username
        ? `${INSTAGRAM_ORIGIN}/${encodeURIComponent(stripAt(options.username))}/following/`
        : undefined,
    });
  }

  async listComments(mediaId: string, options: { count?: number; maxId?: string } = {}): Promise<ToolResult> {
    const id = normalizeMediaId(mediaId);
    if (!id) return this.fail("Missing Instagram media id.");
    return this.requestPath("GET", `/api/v1/media/${encodeURIComponent(id)}/comments/`, {
      query: {
        can_support_threading: "true",
        permalink_enabled: "false",
        count: String(clamp(options.count, 20, 1, 50)),
        ...(options.maxId ? { max_id: options.maxId } : {}),
      },
      referer: `${INSTAGRAM_ORIGIN}/p/${encodeURIComponent(id)}/`,
    });
  }

  async postComment(mediaId: string, text: string, replyToCommentId?: string): Promise<ToolResult> {
    const id = normalizeMediaId(mediaId);
    if (!id) return this.fail("Missing Instagram media id.");
    if (!text.trim()) return this.fail("Missing comment text.");
    return this.requestPath("POST", `/api/v1/web/comments/${encodeURIComponent(id)}/add/`, {
      body: {
        comment_text: text,
        ...(replyToCommentId ? { replied_to_comment_id: replyToCommentId } : {}),
      },
      referer: `${INSTAGRAM_ORIGIN}/p/${encodeURIComponent(id)}/`,
    });
  }

  async deleteComment(mediaId: string, commentId: string): Promise<ToolResult> {
    const media = normalizeMediaId(mediaId);
    const comment = commentId.trim();
    if (!media || !comment) return this.fail("Missing Instagram media or comment id.");
    return this.requestPath(
      "POST",
      `/api/v1/web/comments/${encodeURIComponent(media)}/delete/${encodeURIComponent(comment)}/`,
      { referer: `${INSTAGRAM_ORIGIN}/p/${encodeURIComponent(media)}/` },
    );
  }

  async listConversations(options: { limit?: number; cursor?: string } = {}): Promise<ToolResult> {
    return this.requestPath("GET", "/api/v1/direct_v2/inbox/", {
      query: {
        visual_message_return_type: "unseen",
        thread_message_limit: "10",
        persistentBadging: "true",
        limit: String(clamp(options.limit, 20, 1, 50)),
        ...(options.cursor ? { cursor: options.cursor } : {}),
      },
      referer: `${INSTAGRAM_ORIGIN}/direct/inbox/`,
    });
  }

  async getThread(threadId: string, options: { limit?: number; cursor?: string } = {}): Promise<ToolResult> {
    const id = threadId.trim();
    if (!id) return this.fail("Missing Instagram thread id.");
    return this.requestPath("GET", `/api/v1/direct_v2/threads/${encodeURIComponent(id)}/`, {
      query: {
        visual_message_return_type: "unseen",
        direction: "older",
        limit: String(clamp(options.limit, 20, 1, 50)),
        ...(options.cursor ? { cursor: options.cursor } : {}),
      },
      referer: `${INSTAGRAM_ORIGIN}/direct/t/${encodeURIComponent(id)}/`,
    });
  }

  async sendMessage(threadId: string, text: string): Promise<ToolResult> {
    const id = threadId.trim();
    if (!id) return this.fail("Missing Instagram thread id.");
    if (!text.trim()) return this.fail("Missing message text.");
    const token = randomUuid();
    return this.requestPath("POST", "/api/v1/direct_v2/threads/broadcast/text/", {
      body: {
        action: "send_item",
        thread_ids: JSON.stringify([id]),
        text,
        client_context: token,
        offline_threading_id: token,
        mutation_token: token,
        send_attribution: "message_button",
        is_shh_mode: "0",
        send_silently: "false",
      },
      referer: `${INSTAGRAM_ORIGIN}/direct/t/${encodeURIComponent(id)}/`,
    });
  }

  getSessionSummary(): Record<string, unknown> {
    return {
      ...accountFromSession(this.session),
      loggedIn: hasLoginCookie(this.session),
      cookieNames: Object.keys(this.session.cookies),
    };
  }

  exportSession(): string {
    return serializeSession(this.session);
  }
}

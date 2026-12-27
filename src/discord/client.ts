import { authErrorResult, redactToken, toolError } from "../auth";
import type { TokenValidation, ToolResult } from "../mcp/service";

export const DISCORD_API_BASE = "https://discord.com/api/v10";

export const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type QueryValue = string | number | boolean | undefined | null;

export interface DiscordRequestOptions {
  query?: Record<string, QueryValue>;
  body?: unknown;
}


/** Answers whether one more call of this kind is allowed right now. */
export type CallLimiter = (kind: "any" | "write") => Promise<boolean>;

export interface DiscordClientOptions {
  limiter?: CallLimiter;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const MAX_RETRIES = 2;
const MAX_RETRY_WAIT_SECONDS = 5;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function isSafeApiPath(path: string): boolean {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return false;
  if (path.includes("://") || path.includes("\\") || /\s/.test(path)) return false;
  return /^[A-Za-z0-9@._~!$&'()*+,;=:%/-]+$/.test(path);
}

export function buildDiscordUrl(path: string, query?: Record<string, QueryValue>): string {
  const url = new URL(DISCORD_API_BASE + path);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === "") continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

export function parseRetryAfterSeconds(rawBody: string, headers: Headers): number | null {
  try {
    const parsed = JSON.parse(rawBody) as { retry_after?: unknown };
    if (typeof parsed.retry_after === "number" && Number.isFinite(parsed.retry_after)) {
      return parsed.retry_after;
    }
  } catch {
    // fall through to headers
  }
  const header = headers.get("retry-after");
  if (header !== null) {
    const parsed = Number(header);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function limited(what: string): ToolResult {
  return {
    ok: false,
    result: toolError(
      `Not sent: this server's spam limit for ${what} per minute was reached. ` +
        "Do not retry in a loop. Wait a minute, and tell the user if there is more to do.",
    ),
  };
}

/**
 * Raw proxy to the Discord API. Uses the user's token for this request only.
 * No state is stored on the instance beyond the token it was created with.
 */
export class DiscordClient {
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly limiter: CallLimiter | undefined;

  constructor(token: string, options: DiscordClientOptions = {}) {
    this.token = token;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? defaultSleep;
    this.limiter = options.limiter;
  }

  private headers(hasBody: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: this.token,
      Accept: "application/json",
      "User-Agent": BROWSER_USER_AGENT,
      Origin: "https://discord.com",
      Referer: "https://discord.com/channels/@me",
      "X-Discord-Locale": "en-US",
    };
    if (hasBody) headers["Content-Type"] = "application/json";
    return headers;
  }

  async request(
    method: HttpMethod,
    path: string,
    options: DiscordRequestOptions = {},
  ): Promise<ToolResult> {
    if (!isSafeApiPath(path)) {
      return { ok: false, result: toolError(`Invalid Discord API path: ${path}`) };
    }

    if (this.limiter) {
      if (method !== "GET" && !(await this.limiter("write"))) return limited("changes (messages, reactions, edits)");
      if (!(await this.limiter("any"))) return limited("Discord calls");
    }

    const url = buildDiscordUrl(path, options.query);
    const hasBody = options.body !== undefined && method !== "GET";

    for (let attempt = 0; ; attempt++) {
      let response: Response;
      const fetchImpl = this.fetchImpl;
      try {
        response = await fetchImpl(url, {
          method,
          headers: this.headers(hasBody),
          body: hasBody ? JSON.stringify(options.body) : undefined,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          ok: false,
          result: toolError(redactToken(`Could not reach the Discord API: ${message}`, this.token)),
        };
      }

      if (response.status === 429) {
        const bodyText = await response.text();
        const retryAfter = parseRetryAfterSeconds(bodyText, response.headers);
        if (
          retryAfter !== null &&
          retryAfter >= 0 &&
          retryAfter <= MAX_RETRY_WAIT_SECONDS &&
          attempt < MAX_RETRIES
        ) {
          await this.sleep(Math.ceil(retryAfter * 1000));
          continue;
        }
        return {
          ok: false,
          result: toolError(
            `Discord rate limit hit (HTTP 429). retry_after=${retryAfter ?? "unknown"}s. ` +
              `Wait before retrying. Raw response: ${redactToken(bodyText, this.token)}`,
          ),
        };
      }

      if (response.status === 401 || response.status === 403) {
        const bodyText = await response.text();
        return { ok: false, result: authErrorResult(response.status, bodyText, this.token) };
      }

      if (response.status === 204) {
        return { ok: true, data: { ok: true, status: 204 } };
      }

      if (!response.ok) {
        const bodyText = await response.text();
        const detail = bodyText || response.statusText;
        return {
          ok: false,
          result: toolError(
            redactToken(`Discord API error (HTTP ${response.status}): ${detail}`, this.token),
          ),
        };
      }

      const bodyText = await response.text();
      if (bodyText.length === 0) {
        return { ok: true, data: null };
      }
      try {
        return { ok: true, data: JSON.parse(bodyText) };
      } catch {
        return { ok: true, data: bodyText };
      }
    }
  }
}

export async function validateDiscordToken(
  token: string,
  fetchImpl?: typeof fetch,
): Promise<TokenValidation> {
  const client = new DiscordClient(token, fetchImpl ? { fetchImpl } : {});
  const result = await client.request("GET", "/users/@me");
  if (result.ok) return { ok: true, data: result.data };
  const text = result.result.content[0].text;
  if (text.startsWith("Discord rejected the request (HTTP 401)") || text.startsWith("Discord rejected the request (HTTP 403)")) {
    return {
      ok: false,
      status: 401,
      error: "Discord rejected that token. Make sure it is a valid, current Discord user token and try again.",
    };
  }
  return {
    ok: false,
    status: 401,
    error: redactToken(text, token),
  };
}

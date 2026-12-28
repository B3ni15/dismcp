import { redactToken, toolError } from "../auth";
import { isSafeApiPath, type HttpMethod } from "../discord/client";
import type { TokenValidation, ToolResult } from "../mcp/service";

const UNIFI_API_BASE = "https://api.ui.com";
const TIMEOUT_MS = 30_000;

export type UnifiQuery = Record<string, string | number | boolean | string[] | undefined>;

/** Path prefix of the Network API on one console, reached through UniFi's cloud connector. */
export function networkPath(consoleId: string): string {
  // Console IDs contain ":", which UniFi's own examples leave unescaped.
  const id = encodeURIComponent(consoleId).replace(/%3A/g, ":");
  return `/v1/connector/consoles/${id}/proxy/network/integration/v1`;
}

/** Raw proxy to the UniFi cloud API. The key lives only as long as this instance. */
export class UnifiClient {
  constructor(
    private readonly key: string,
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  async request(
    method: HttpMethod,
    path: string,
    options: { query?: UnifiQuery; body?: unknown } = {},
  ): Promise<ToolResult> {
    if (!isSafeApiPath(path) || !path.startsWith("/v1/")) {
      return { ok: false, result: toolError(`Invalid UniFi API path: ${path}. It must start with /v1/.`) };
    }
    const url = new URL(UNIFI_API_BASE + path);
    for (const [name, value] of Object.entries(options.query ?? {})) {
      if (value === undefined || value === "") continue;
      for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(name, String(item));
    }
    const hasBody = options.body !== undefined && method !== "GET";
    const fail = (text: string): ToolResult => ({ ok: false, result: toolError(redactToken(text, this.key)) });

    let status: number;
    let retryAfter: string | null;
    let text: string;
    try {
      const { fetchImpl } = this;
      const response = await fetchImpl(url.toString(), {
        method,
        headers: {
          "X-API-Key": this.key,
          Accept: "application/json",
          ...(hasBody ? { "Content-Type": "application/json" } : {}),
        },
        body: hasBody ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = response.status;
      retryAfter = response.headers.get("retry-after");
      text = await response.text();
    } catch (error) {
      return fail(`Could not reach the UniFi API: ${error instanceof Error ? error.message : String(error)}`);
    }

    if (status === 401) {
      return fail(`UniFi rejected the API key (HTTP 401), so you are signed out. Sign in to the UniFi MCP again with a valid key (Claude Code: /mcp). Response: ${text}`);
    }
    if (status === 403) {
      return fail(`The UniFi API key has no access to this (HTTP 403). Check the key's scope and consoles. Response: ${text}`);
    }
    if (status === 429) {
      return fail(`UniFi rate limit hit (HTTP 429). retry_after=${retryAfter ?? "unknown"}s. Response: ${text}`);
    }
    if (status < 200 || status >= 300) return fail(`UniFi API error (HTTP ${status}): ${text}`);
    if (text.length === 0) return { ok: true, data: { ok: true, status } };
    try {
      return { ok: true, data: JSON.parse(text) };
    } catch {
      return { ok: true, data: text };
    }
  }
}

export async function validateUnifiKey(key: string, fetchImpl?: typeof fetch): Promise<TokenValidation> {
  const result = await new UnifiClient(key, fetchImpl).request("GET", "/v1/whoami");
  if (result.ok) return { ok: true, data: result.data };
  return { ok: false, status: 401, error: result.result.content[0]!.text };
}

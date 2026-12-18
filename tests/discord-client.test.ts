import { describe, expect, it, vi } from "vitest";
import {
  DISCORD_API_BASE,
  DiscordClient,
  buildDiscordUrl,
  isSafeApiPath,
} from "../src/discord/client";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("Discord URL helpers", () => {
  it("builds URLs and filters empty query values", () => {
    const url = buildDiscordUrl("/channels/123/messages", {
      limit: 50,
      before: "999",
      after: undefined,
      around: null,
      flag: false,
      empty: "",
    });
    expect(url).toBe(`${DISCORD_API_BASE}/channels/123/messages?limit=50&before=999&flag=false`);
  });

  it("validates API paths", () => {
    expect(isSafeApiPath("/users/@me")).toBe(true);
    expect(isSafeApiPath("users/@me")).toBe(false);
    expect(isSafeApiPath("//evil.example/x")).toBe(false);
    expect(isSafeApiPath("https://evil.example/x")).toBe(false);
    expect(isSafeApiPath("/x y")).toBe(false);
    expect(isSafeApiPath("/x\\y")).toBe(false);
  });
});

describe("DiscordClient", () => {
  it("sends the raw user token and browser-like headers, returning raw JSON", async () => {
    const payload = { id: "123", username: "beni" };
    const fetchImpl = vi.fn(async () => jsonResponse(payload));
    const client = new DiscordClient("user-token", { fetchImpl: fetchImpl as unknown as typeof fetch });

    const result = await client.request("GET", "/users/@me", { query: { with_counts: true } });

    expect(result).toEqual({ ok: true, data: payload });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${DISCORD_API_BASE}/users/@me?with_counts=true`);
    expect(init.method).toBe("GET");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("user-token");
    expect(headers.Origin).toBe("https://discord.com");
    expect(init.body).toBeUndefined();
  });

  it("serialises JSON bodies for POST requests", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ id: "msg" }));
    const client = new DiscordClient("tok", { fetchImpl: fetchImpl as unknown as typeof fetch });

    await client.request("POST", "/channels/1/messages", { body: { content: "hi" } });

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.body).toBe('{"content":"hi"}');
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  it("maps 204 responses to an ok marker", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    const client = new DiscordClient("tok", { fetchImpl: fetchImpl as unknown as typeof fetch });

    const result = await client.request("DELETE", "/channels/1/messages/2");
    expect(result).toEqual({ ok: true, data: { ok: true, status: 204 } });
  });

  it("retries short 429 responses and then returns the raw data", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: "rate limited", retry_after: 0.25 }, 429))
      .mockResolvedValueOnce(jsonResponse([{ id: "1" }]));
    const sleep = vi.fn(async () => undefined);
    const client = new DiscordClient("tok", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep,
    });

    const result = await client.request("GET", "/channels/1/messages");
    expect(result).toEqual({ ok: true, data: [{ id: "1" }] });
    expect(sleep).toHaveBeenCalledWith(250);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("returns an error result instead of waiting for long rate limits", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ message: "rate limited", retry_after: 12.5 }, 429));
    const sleep = vi.fn(async () => undefined);
    const client = new DiscordClient("tok", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep,
    });

    const result = await client.request("GET", "/channels/1/messages");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.result.isError).toBe(true);
      expect(result.result.content[0].text).toContain("429");
      expect(result.result.content[0].text).toContain("12.5");
    }
    expect(sleep).not.toHaveBeenCalled();
  });

  it("returns login guidance on 401 without leaking the token", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ message: "401: Unauthorized", echoed: "super-secret-token" }, 401),
    );
    const client = new DiscordClient("super-secret-token", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const result = await client.request("GET", "/users/@me");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const text = result.result.content[0].text;
      expect(text).toContain("https://dismcp.devbeni.lol/#connect");
      expect(text).toContain("HTTP 401");
      expect(text).not.toContain("super-secret-token");
    }
  });

  it("passes through raw Discord errors for other statuses", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ message: "Unknown Channel", code: 10003 }, 404));
    const client = new DiscordClient("tok", { fetchImpl: fetchImpl as unknown as typeof fetch });

    const result = await client.request("GET", "/channels/404");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.result.content[0].text).toContain("HTTP 404");
      expect(result.result.content[0].text).toContain("Unknown Channel");
      expect(result.result.content[0].text).toContain("10003");
    }
  });

  it("rejects unsafe paths before calling fetch", async () => {
    const fetchImpl = vi.fn();
    const client = new DiscordClient("tok", { fetchImpl: fetchImpl as unknown as typeof fetch });
    const result = await client.request("GET", "https://evil.example/x");
    expect(result.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  HTML_CSP,
  jsonResponse,
  readJsonBody,
  withSecurityHeaders,
} from "../src/http";
import { validateDiscordToken } from "../src/discord/client";

describe("HTTP helpers", () => {
  it("marks JSON responses as no-store with nosniff", async () => {
    const response = jsonResponse({ ok: true });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(await response.json()).toEqual({ ok: true });
  });

  it("adds HTML security headers including CSP", () => {
    const base = new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
    const secured = withSecurityHeaders(base, true);
    expect(secured.headers.get("Content-Security-Policy")).toBe(HTML_CSP);
    expect(secured.headers.get("X-Frame-Options")).toBe("DENY");
    expect(secured.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(secured.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("parses JSON bodies and rejects oversized or invalid ones", async () => {
    const ok = await readJsonBody<{ a: number }>(
      new Request("https://x.test/", { method: "POST", body: '{"a":1}' }),
    );
    expect(ok).toEqual({ ok: true, body: { a: 1 } });

    const invalid = await readJsonBody(new Request("https://x.test/", { method: "POST", body: "{" }));
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.response.status).toBe(400);

    const tooBig = await readJsonBody(
      new Request("https://x.test/", { method: "POST", body: JSON.stringify({ a: "x".repeat(100) }) }),
      32,
    );
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) expect(tooBig.response.status).toBe(413);
  });

  it("validates a token and returns the raw user payload", async () => {
    const user = { id: "1", username: "beni", global_name: "Beni" };
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify(user), { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    const result = await validateDiscordToken("good-token", fetchImpl as unknown as typeof fetch);
    expect(result).toEqual({ ok: true, data: user });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe("good-token");
  });

  it("reports invalid tokens without leaking them", async () => {
    const token = "bad-secret-token";
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ message: `401: Unauthorized ${token}` }), { status: 401 }),
    );
    const result = await validateDiscordToken(token, fetchImpl as unknown as typeof fetch);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(401);
      expect(result.error).not.toContain(token);
    }
  });
});

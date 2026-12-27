import { describe, expect, it } from "vitest";
import {
  LOGIN_URL,
  authErrorResult,
  extractToken,
  loginRequiredMessage,
  redactToken,
} from "../src/auth";

function req(url: string, headers: Record<string, string> = {}) {
  return new Request(url, { headers });
}

describe("extractToken", () => {
  const base = "https://mcp.devbeni.lol/mcp";

  it("prefers X-Discord-Token over everything else", () => {
    const request = req(`${base}?token=from-query`, {
      "X-Discord-Token": "from-header",
      Authorization: "Bearer from-auth",
    });
    expect(extractToken(request)).toBe("from-header");
  });

  it("reads Authorization Bearer and raw values", () => {
    expect(extractToken(req(base, { Authorization: "Bearer abc.def" }))).toBe("abc.def");
    expect(extractToken(req(base, { Authorization: "abc.def" }))).toBe("abc.def");
  });

  it("falls back to the token query parameter", () => {
    expect(extractToken(req(`${base}?token=query-token`))).toBe("query-token");
  });

  it("returns null when no token is present", () => {
    expect(extractToken(req(base))).toBeNull();
  });
});

describe("redaction and login guidance", () => {
  it("redacts raw and URL-encoded tokens", () => {
    const token = "abc+/=def";
    const text = `leak ${token} and ${encodeURIComponent(token)}`;
    const redacted = redactToken(text, token);
    expect(redacted).not.toContain(token);
    expect(redacted).not.toContain(encodeURIComponent(token));
    expect(redacted).toContain("***");
  });

  it("mentions the login URL and that nothing is stored server-side", () => {
    const message = loginRequiredMessage();
    expect(message).toContain(LOGIN_URL);
    expect(message.toLowerCase()).toContain("keeps no account database");
  });

  it("builds auth error results without echoing the token", () => {
    const token = "secret-token-value";
    const result = authErrorResult(401, `{"message":"401: Unauthorized","token":"${token}"}`, token);
    expect(result.isError).toBe(true);
    const text = result.content[0].text;
    expect(text).toContain(LOGIN_URL);
    expect(text).toContain("HTTP 401");
    expect(text).not.toContain(token);
  });
});

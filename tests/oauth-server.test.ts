import { afterEach, describe, expect, it, vi } from "vitest";
import { authorizeMcp } from "../src/oauth/mcp-auth";
import { isAllowedRedirectUri, matchesRedirectUri } from "../src/oauth/redirect";
import { unseal } from "../src/oauth/seal";
import { handleOAuth } from "../src/oauth/server";
import { DISCORD, UNIFI } from "../src/services";

const KEY = btoa("k".repeat(32));
const BASE = "https://mcp.test";
const VERIFIER = "v".repeat(43);
const REDIRECT = "http://localhost:5000/callback";

const okDiscord = (async () =>
  new Response(JSON.stringify({ id: "1", username: "u" }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })) as unknown as typeof fetch;
const badDiscord = (async () =>
  new Response(JSON.stringify({ message: "401: Unauthorized" }), { status: 401 })) as unknown as typeof fetch;

async function challenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

async function call(
  path: string,
  init?: RequestInit,
  key: string | undefined = KEY,
  discord = okDiscord,
): Promise<Response> {
  const response = await handleOAuth(new Request(BASE + path, init), key, discord);
  if (!response) throw new Error(`not handled: ${path}`);
  return response;
}

const postJson = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const postForm = (body: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(body).toString(),
});

async function register(redirectUris: string[] = [REDIRECT]): Promise<string> {
  const response = await call("/register", postJson({ redirect_uris: redirectUris, client_name: "Test" }));
  expect(response.status).toBe(201);
  return ((await response.json()) as { client_id: string }).client_id;
}

async function approve(clientId: string, overrides: Record<string, unknown> = {}, discord = okDiscord) {
  return call(
    "/api/oauth/approve",
    postJson({
      client_id: clientId,
      redirect_uri: REDIRECT,
      state: "xyz",
      code_challenge: await challenge(VERIFIER),
      code_challenge_method: "S256",
      service: "discord",
      credential: "discord-token",
      ...overrides,
    }),
    KEY,
    discord,
  );
}

async function getCode(clientId: string, overrides: Record<string, unknown> = {}): Promise<URL> {
  const response = await approve(clientId, overrides);
  expect(response.status).toBe(200);
  return new URL(((await response.json()) as { redirect_to: string }).redirect_to);
}

const exchange = (clientId: string, code: string, overrides: Record<string, string> = {}) =>
  call(
    "/token",
    postForm({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      redirect_uri: REDIRECT,
      code_verifier: VERIFIER,
      ...overrides,
    }),
  );

const errorOf = async (response: Response) => ((await response.json()) as { error: string }).error;

afterEach(() => {
  vi.useRealTimers();
});

describe("redirect URIs", () => {
  it("allows https, loopback http and app schemes", () => {
    for (const uri of ["https://claude.ai/cb", "http://localhost:1/cb", "http://127.0.0.1/cb", "cursor://x/cb"]) {
      expect(isAllowedRedirectUri(uri), uri).toBe(true);
    }
  });

  it("rejects script, data, file, plain http and fragments", () => {
    for (const uri of ["javascript:alert(1)", "data:text/html,x", "file:///c", "http://evil.com/cb", "https://a.com/#f", "nonsense"]) {
      expect(isAllowedRedirectUri(uri), uri).toBe(false);
    }
  });

  it("ignores only the port, and only on loopback", () => {
    expect(matchesRedirectUri([REDIRECT], "http://localhost:6000/callback")).toBe(true);
    expect(matchesRedirectUri([REDIRECT], "http://localhost:5000/other")).toBe(false);
    expect(matchesRedirectUri([REDIRECT], "http://127.0.0.1:5000/callback")).toBe(false);
    expect(matchesRedirectUri(["https://a.com/cb"], "https://a.com:8443/cb")).toBe(false);
  });
});

describe("OAuth endpoints", () => {
  it("ignores other paths", async () => {
    expect(await handleOAuth(new Request(`${BASE}/mcp`), KEY)).toBeNull();
    expect(await handleOAuth(new Request(`${BASE}/authorize`), KEY)).toBeNull();
  });

  it("publishes metadata with CORS", async () => {
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      const response = await call(path);
      expect(await response.json()).toEqual({ resource: `${BASE}/mcp`, authorization_servers: [BASE] });
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    }
    const server = (await (await call("/.well-known/oauth-authorization-server")).json()) as Record<string, unknown>;
    expect(server).toMatchObject({
      issuer: BASE,
      authorization_endpoint: `${BASE}/authorize`,
      token_endpoint: `${BASE}/token`,
      registration_endpoint: `${BASE}/register`,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
    expect((await call("/token", { method: "OPTIONS" })).status).toBe(204);
  });

  it("gives each service its own issuer", async () => {
    for (const id of ["discord", "unifi"]) {
      const resource = await call(`/.well-known/oauth-protected-resource/${id}/mcp`);
      expect(await resource.json()).toEqual({ resource: `${BASE}/${id}/mcp`, authorization_servers: [`${BASE}/${id}`] });
      const server = await call(`/.well-known/oauth-authorization-server/${id}`);
      expect(await server.json()).toMatchObject({
        issuer: `${BASE}/${id}`,
        authorization_endpoint: `${BASE}/${id}/authorize`,
        token_endpoint: `${BASE}/${id}/token`,
        registration_endpoint: `${BASE}/${id}/register`,
      });
      expect((await call(`/${id}/register`, postJson({ redirect_uris: [REDIRECT] }))).status).toBe(201);
    }
  });

  it("serves one server at the root of its own domain", async () => {
    const at = async (path: string, init?: RequestInit) =>
      (await handleOAuth(new Request(`https://unifi.mcp.test${path}`, init), KEY, okDiscord)) as Response;
    const resource = await (await at("/.well-known/oauth-protected-resource/mcp")).json();
    expect(resource).toEqual({ resource: "https://unifi.mcp.test/mcp", authorization_servers: ["https://unifi.mcp.test"] });
    expect(await (await at("/.well-known/oauth-authorization-server")).json()).toMatchObject({
      issuer: "https://unifi.mcp.test",
      token_endpoint: "https://unifi.mcp.test/token",
    });

    const clientId = await register();
    const code = (await getCode(clientId, { service: "unifi", credential: "unifi-key" })).searchParams.get("code") as string;
    const form = { grant_type: "authorization_code", client_id: clientId, code, redirect_uri: REDIRECT, code_verifier: VERIFIER };
    expect((await at("/token", postForm(form))).status).toBe(200);
  });

  it("never lets a UniFi sign-in work as a Discord one", async () => {
    const clientId = await register();
    const code = (await getCode(clientId, { service: "unifi", credential: "unifi-key" })).searchParams.get("code") as string;
    expect(await errorOf(await exchange(clientId, code))).toBe("invalid_grant");

    const form = { grant_type: "authorization_code", client_id: clientId, code, redirect_uri: REDIRECT, code_verifier: VERIFIER };
    const response = await call("/unifi/token", postForm(form));
    const { access_token } = (await response.json()) as { access_token: string };
    const mcp = (id: string) =>
      new Request(`${BASE}/${id}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${access_token}` } });
    expect(await authorizeMcp(mcp("unifi"), KEY, UNIFI)).toEqual({ token: "unifi-key" });

    const rejected = await authorizeMcp(mcp("discord"), KEY, DISCORD);
    if (!("response" in rejected)) throw new Error("expected a rejection");
    expect(rejected.response.headers.get("WWW-Authenticate")).toContain(
      `${BASE}/.well-known/oauth-protected-resource/discord/mcp`,
    );
  });

  it("runs the full flow and seals the Discord token", async () => {
    const clientId = await register();

    const info = await call(`/api/oauth/client?client_id=${clientId}&redirect_uri=${encodeURIComponent(REDIRECT)}`);
    expect(await info.json()).toEqual({ client_name: "Test", redirect_host: "localhost:5000", trusted: true });

    const redirect = await getCode(clientId);
    expect(redirect.searchParams.get("state")).toBe("xyz");

    const response = await exchange(clientId, redirect.searchParams.get("code") as string);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = (await response.json()) as { access_token: string; token_type: string };
    expect(body.token_type).toBe("Bearer");
    expect(body.access_token.startsWith("dmcp_")).toBe(true);
    expect(await unseal(KEY, "access", body.access_token.slice(5))).toEqual({ t: "discord-token" });
  });

  it("keeps the query already present in redirect_uri", async () => {
    const uri = "https://claude.ai/cb?keep=1";
    const redirect = await getCode(await register([uri]), { redirect_uri: uri });
    expect(redirect.searchParams.get("keep")).toBe("1");
    expect(redirect.searchParams.get("state")).toBe("xyz");
    expect(redirect.searchParams.get("code")).toBeTruthy();
  });

  it("marks unknown hosts as untrusted", async () => {
    const uri = "https://evil.example/cb";
    const clientId = await register([uri]);
    const info = await call(`/api/oauth/client?client_id=${clientId}&redirect_uri=${encodeURIComponent(uri)}`);
    expect(await info.json()).toMatchObject({ redirect_host: "evil.example", trusted: false });
  });

  it("rejects bad or oversized registrations", async () => {
    const many = Array.from({ length: 6 }, (_, i) => `https://a.com/${i}`);
    for (const body of [
      {},
      { redirect_uris: [] },
      { redirect_uris: ["http://evil.com/cb"] },
      { redirect_uris: many },
      { redirect_uris: [`https://a.com/${"x".repeat(520)}`] },
    ]) {
      const response = await call("/register", postJson(body));
      expect(response.status).toBe(400);
      expect(await errorOf(response)).toBe("invalid_redirect_uri");
    }
    const longName = await call("/register", postJson({ redirect_uris: [REDIRECT], client_name: "n".repeat(101) }));
    expect(await errorOf(longName)).toBe("invalid_client_metadata");
  });

  it("refuses to approve a wrong client, URI, PKCE or Discord token", async () => {
    const clientId = await register();
    expect((await approve("junk")).status).toBe(400);
    expect((await approve(clientId, { redirect_uri: "https://evil.com/cb" })).status).toBe(400);
    expect((await approve(clientId, { code_challenge_method: "plain" })).status).toBe(400);
    expect((await approve(clientId, { code_challenge: "" })).status).toBe(400);
    expect((await approve(clientId, { service: "other" })).status).toBe(400);
    expect((await approve(clientId, {}, badDiscord)).status).toBe(401);
  });

  it("rejects a wrong verifier, URI, client, grant type and an expired code", async () => {
    const clientId = await register();
    const code = (await getCode(clientId)).searchParams.get("code") as string;

    const wrongVerifier = await exchange(clientId, code, { code_verifier: "w".repeat(43) });
    expect(wrongVerifier.status).toBe(400);
    expect(await errorOf(wrongVerifier)).toBe("invalid_grant");
    expect(await errorOf(await exchange(clientId, code, { redirect_uri: "http://localhost:5001/callback" }))).toBe("invalid_grant");
    expect(await errorOf(await exchange(await register(), code))).toBe("invalid_grant");
    expect(await errorOf(await exchange(clientId, code, { grant_type: "refresh_token" }))).toBe("unsupported_grant_type");

    vi.useFakeTimers({ now: Date.now() + 61_000 });
    expect(await errorOf(await exchange(clientId, code))).toBe("invalid_grant");
  });

  it("answers 503 without TOKEN_KEY", async () => {
    const response = await handleOAuth(new Request(`${BASE}/register`, postJson({ redirect_uris: [REDIRECT] })), undefined);
    expect(response?.status).toBe(503);
    expect(await errorOf(response as Response)).toBe("server_error");
  });
});

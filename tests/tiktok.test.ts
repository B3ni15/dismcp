import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AddTool } from "../src/mcp/service";
import { authorizeMcp } from "../src/oauth/mcp-auth";
import { unseal } from "../src/oauth/seal";
import { handleOAuth } from "../src/oauth/server";
import { DISCORD, TIKTOK } from "../src/services";
import { TiktokClient } from "../src/tiktok/client";

const KEY = btoa("k".repeat(32));
const BASE = "https://mcp.test";
const REDIRECT = "http://localhost:5000/callback";
const VERIFIER = "v".repeat(43);
const ENV = { TIKTOK_CLIENT_KEY: "app-key", TIKTOK_CLIENT_SECRET: "app-secret" };
const CHALLENGE = Buffer.from(
  await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER)),
).toString("base64url");

const tokens = (n: number, expires = 7200) =>
  Response.json({ access_token: `act.${n}`, refresh_token: `rft.${n}`, expires_in: expires, open_id: "o" });

let answers: Response[];
let sent: URLSearchParams[];
const upstream = (async (_url: string, init: RequestInit) => {
  sent.push(new URLSearchParams((init.body as string | undefined) ?? ""));
  const next = answers.shift();
  if (!next) throw new Error("network down");
  return next;
}) as unknown as typeof fetch;

async function call(path: string, init?: RequestInit, env: object = ENV): Promise<Response> {
  const response = await handleOAuth(new Request(BASE + path, init), KEY, upstream, env);
  if (!response) throw new Error(`not handled: ${path}`);
  return response;
}
const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });
const form = (body: Record<string, string>): RequestInit => ({ method: "POST", body: new URLSearchParams(body).toString() });

async function start(env: object = ENV) {
  const registered = await call("/tiktok/register", json({ redirect_uris: [REDIRECT] }));
  const { client_id: clientId } = (await registered.json()) as { client_id: string };
  const response = await call(
    "/api/oauth/approve",
    json({
      service: "tiktok",
      client_id: clientId,
      redirect_uri: REDIRECT,
      state: "xyz",
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
    }),
    env,
  );
  return { clientId, response };
}

async function signIn() {
  const { clientId, response } = await start();
  const cookie = response.headers.get("Set-Cookie")!.split(";")[0]!;
  const target = new URL(((await response.json()) as { redirect_to: string }).redirect_to);
  return { clientId, cookie, target, state: target.searchParams.get("state")! };
}

const back = (query: Record<string, string>, cookie = "") =>
  call(`/tiktok/callback?${new URLSearchParams(query)}`, { headers: { Cookie: cookie } });

async function firstTokens() {
  const { clientId, cookie, state } = await signIn();
  const response = await back({ code: "tt-code", state }, `other=1; ${cookie}`);
  const code = new URL(response.headers.get("Location")!).searchParams.get("code")!;
  const issued = await call(
    "/tiktok/token",
    form({ grant_type: "authorization_code", client_id: clientId, code, redirect_uri: REDIRECT, code_verifier: VERIFIER }),
  );
  return { clientId, body: (await issued.json()) as Record<string, any> };
}

const mcp = (token: string, header = "Authorization") =>
  new Request(`${BASE}/tiktok/mcp`, { method: "POST", headers: { [header]: token } });

beforeEach(() => {
  vi.useRealTimers();
  answers = [];
  sent = [];
});

describe("TikTok sign-in", () => {
  it("sends the user to TikTok with a state bound to a cookie", async () => {
    const { response } = await start();
    const cookie = response.headers.get("Set-Cookie")!;
    for (const part of ["__Host-signin=", "HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(cookie).toContain(part);
    const target = new URL(((await response.json()) as { redirect_to: string }).redirect_to);
    expect(target.origin + target.pathname).toBe("https://www.tiktok.com/v2/auth/authorize/");
    expect(target.searchParams.get("client_key")).toBe("app-key");
    expect(target.searchParams.get("redirect_uri")).toBe(`${BASE}/tiktok/callback`);
    expect(target.href).not.toContain("app-secret");
    expect(target.href).not.toContain(cookie.split(";")[0]!.split("=")[1]);
  });

  it("finishes the sign-in and hands the MCP client expiring tokens", async () => {
    answers = [tokens(1)];
    const { body } = await firstTokens();
    expect(Object.fromEntries(sent[0]!)).toMatchObject({
      grant_type: "authorization_code",
      code: "tt-code",
      client_secret: "app-secret",
      redirect_uri: `${BASE}/tiktok/callback`,
    });
    expect(body.expires_in).toBeGreaterThan(7000);
    expect(body.expires_in).toBeLessThan(7200);
    expect(JSON.stringify(body)).not.toMatch(/act\.1|rft\.1/);
    expect(await authorizeMcp(mcp(`Bearer ${body.access_token}`), KEY, TIKTOK)).toEqual({ token: "act.1" });
    expect("response" in (await authorizeMcp(mcp(`Bearer ${body.access_token}`), KEY, DISCORD))).toBe(true);
  });

  it("refuses a callback from another browser and one that is too old", async () => {
    const { cookie, state } = await signIn();
    expect((await back({ code: "c", state })).status).toBe(400);
    expect((await back({ code: "c", state }, "__Host-signin=wrong")).status).toBe(400);
    expect((await back({ code: "c", state: "junk" }, cookie)).status).toBe(400);
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000 });
    expect((await back({ code: "c", state }, cookie)).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("tells the MCP client when the user cancels or TikTok fails", async () => {
    const { cookie, state } = await signIn();
    const cancelled = new URL((await back({ error: "access_denied", state }, cookie)).headers.get("Location")!);
    expect(cancelled.origin + cancelled.pathname).toBe(REDIRECT);
    expect(cancelled.searchParams.get("error")).toBe("access_denied");
    expect(cancelled.searchParams.get("state")).toBe("xyz");
    const failed = new URL((await back({ code: "c", state }, cookie)).headers.get("Location")!);
    expect(failed.searchParams.get("error")).toBe("server_error");
  });

  describe("with a QR code", () => {
    const code = (extra = "client_ticket=tobefilled&x=1") =>
      Response.json({ scan_qrcode_url: `aweme://authorize?client_key=app-key&${extra}`, token: "qr-token" });
    const start = async () => {
      const registered = await call("/tiktok/register", json({ redirect_uris: [REDIRECT] }));
      const { client_id: clientId } = (await registered.json()) as { client_id: string };
      const response = await call(
        "/api/oauth/qr/start",
        json({
          service: "tiktok",
          client_id: clientId,
          redirect_uri: REDIRECT,
          state: "xyz",
          code_challenge: CHALLENGE,
          code_challenge_method: "S256",
        }),
      );
      return { clientId, response };
    };
    const status = async (id: string) =>
      (await (await call("/api/oauth/qr/status", json({ service: "tiktok", id }))).json()) as Record<string, any>;
    /** The ticket is only inside the QR picture and the sealed id, so read it from the seal. */
    const ticketOf = async (id: string) => (await unseal<{ n: string }>(KEY, "qr:tiktok", id))!.n;

    it("shows the account, then hands over the sign-in", async () => {
      answers = [code()];
      const { clientId, response } = await start();
      const { id, qr_svg: svg } = (await response.json()) as Record<string, string>;
      expect(svg).toContain("<svg");
      expect(JSON.stringify(svg) + id).not.toMatch(/qr-token|app-secret/);
      const ticket = await ticketOf(id!);

      answers = [Response.json({ client_ticket: "", status: "new" })];
      expect(await status(id!)).toEqual({ status: "pending" });
      answers = [Response.json({ client_ticket: ticket, status: "scanned" })];
      expect(await status(id!)).toEqual({ status: "scanned" });
      answers = [
        Response.json({ client_ticket: ticket, status: "confirmed", redirect_uri: `${BASE}/tiktok/callback?code=c1` }),
        tokens(1),
        Response.json({ data: { user: { display_name: "Beni", username: "beni", avatar_url: "https://a" } }, error: { code: "ok" } }),
      ];
      const ready = await status(id!);
      expect(ready).toMatchObject({ status: "ready", account: { name: "Beni", detail: "@beni", avatar: "https://a" } });
      expect(sent.find((body) => body.get("code") === "c1")!.get("redirect_uri")).toBe(`${BASE}/tiktok/callback`);

      const target = new URL(ready.redirect_to);
      expect(target.searchParams.get("state")).toBe("xyz");
      const issued = await call(
        "/tiktok/token",
        form({
          grant_type: "authorization_code",
          client_id: clientId,
          code: target.searchParams.get("code")!,
          redirect_uri: REDIRECT,
          code_verifier: VERIFIER,
        }),
      );
      const { access_token } = (await issued.json()) as { access_token: string };
      expect(await authorizeMcp(mcp(`Bearer ${access_token}`), KEY, TIKTOK)).toEqual({ token: "act.1" });
    });

    it("rejects an answer with another ticket", async () => {
      answers = [code()];
      const { id } = (await (await start()).response.json()) as { id: string };
      const confirmed = { client_ticket: "other", status: "confirmed", code: "c1" };
      answers = [Response.json(confirmed), tokens(1)];
      expect((await status(id)).status).toBe("error");
      expect(answers).toHaveLength(1);
    });

    it("handles used codes, network trouble, a missing ticket and junk", async () => {
      answers = [code()];
      const { id } = (await (await start()).response.json()) as { id: string };
      expect(await status(id)).toEqual({ status: "pending" });
      answers = [Response.json({ client_ticket: await ticketOf(id), status: "utilised" })];
      expect(await status(id)).toEqual({ status: "expired" });
      expect((await status("junk")).error).toBeTruthy();
      answers = [code("x=1")];
      expect((await start()).response.status).toBe(503);
    });
  });

  it("refreshes with the rotated token and only for the same client", async () => {
    answers = [tokens(1), tokens(2), tokens(3)];
    const { clientId, body } = await firstTokens();
    const refresh = (token: string, client = clientId) =>
      call("/tiktok/token", form({ grant_type: "refresh_token", client_id: client, refresh_token: token }));

    const second = (await (await refresh(body.refresh_token)).json()) as Record<string, any>;
    expect(sent[1]!.get("refresh_token")).toBe("rft.1");
    expect(await authorizeMcp(mcp(`Bearer ${second.access_token}`), KEY, TIKTOK)).toEqual({ token: "act.2" });
    await refresh(second.refresh_token);
    expect(sent[2]!.get("refresh_token")).toBe("rft.2");

    expect((await refresh(body.refresh_token, "someone-else")).status).toBe(400);
    expect((await refresh(body.access_token)).status).toBe(400);
    expect(sent).toHaveLength(3);
  });

  it("asks for a new sign-in only when TikTok rejects the refresh token", async () => {
    answers = [tokens(1), Response.json({ error: "invalid_grant" }, { status: 400 })];
    const { clientId, body } = await firstTokens();
    const refresh = () =>
      call("/tiktok/token", form({ grant_type: "refresh_token", client_id: clientId, refresh_token: body.refresh_token }));
    const rejected = await refresh();
    expect([rejected.status, ((await rejected.json()) as any).error]).toEqual([400, "invalid_grant"]);
    const down = await refresh();
    expect([down.status, ((await down.json()) as any).error]).toEqual([503, "temporarily_unavailable"]);
  });

  it("answers 401 for expired and for raw tokens", async () => {
    answers = [tokens(1)];
    const { body } = await firstTokens();
    vi.useFakeTimers({ now: Date.now() + 7200_000 });
    for (const request of [mcp(`Bearer ${body.access_token}`), mcp("Bearer act.raw"), mcp("act.raw", "X-TikTok-Token")]) {
      const result = await authorizeMcp(request, KEY, TIKTOK);
      if (!("response" in result)) throw new Error("expected a rejection");
      expect(result.response.status).toBe(401);
      expect(result.response.headers.get("WWW-Authenticate")).toContain("invalid_token");
    }
  });

  it("offers refresh only where it exists, and says when TikTok is not set up", async () => {
    const grants = async (id: string) =>
      ((await (await call(`/.well-known/oauth-authorization-server/${id}`)).json()) as any).grant_types_supported;
    expect(await grants("tiktok")).toContain("refresh_token");
    expect(await grants("discord")).not.toContain("refresh_token");
    expect((await start({})).response.status).toBe(503);
  });
});

describe("TikTok tools", () => {
  const tools = new Map<string, any>();
  const add: AddTool<TiktokClient> = (tool) => void tools.set(tool.name, tool);
  for (const register of TIKTOK.tools) register(add);

  async function run(name: string, args: object, ...responses: Response[]) {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => responses.shift()!);
    const tool = tools.get(name);
    const result = await tool.handler(tool.inputSchema.parse(args), new TiktokClient("act.secret", fetchImpl as never));
    return { result, calls: fetchImpl.mock.calls };
  }
  const ok = (data: object) => Response.json({ data, error: { code: "ok", message: "" } });
  const video = (headers: Record<string, string>, size = 10) =>
    new Response("x".repeat(size), { headers: { "content-length": String(size), ...headers } });

  it("registers the documented tools", () => {
    expect(tools.size).toBe(5);
  });

  it("asks TikTok for the documented fields and pages", async () => {
    const { result, calls } = await run("tiktok_list_videos", { max_count: 5, cursor: 7 }, ok({ videos: [] }));
    expect(result).toEqual({ ok: true, data: { videos: [] } });
    const url = new URL(calls[0]![0]);
    expect(url.origin + url.pathname).toBe("https://open.tiktokapis.com/v2/video/list/");
    expect(url.searchParams.get("fields")).toContain("view_count");
    expect(JSON.parse(calls[0]![1].body as string)).toEqual({ max_count: 5, cursor: 7 });
  });

  it("treats an error inside HTTP 200 as an error and hides the token", async () => {
    const error = Response.json({ error: { code: "internal_error", message: "bad act.secret" } });
    const { result } = await run("tiktok_get_profile", {}, error);
    expect(result.ok).toBe(false);
    expect(result.result.content[0].text).not.toContain("act.secret");
  });

  it("sends a video file to the drafts", async () => {
    vi.stubGlobal(
      "FixedLengthStream",
      class extends TransformStream {
        constructor() {
          super();
        }
      },
    );
    const started = ok({ publish_id: "p1", upload_url: "https://open-upload.tiktokapis.com/video/?x=1" });
    const { result, calls } = await run(
      "tiktok_upload_draft",
      { video_url: "https://files.test/a.mp4?dl=1" },
      video({ "content-type": "application/octet-stream" }),
      started,
      new Response(null, { status: 201 }),
    );
    expect(result.data.publish_id).toBe("p1");
    expect(JSON.parse(calls[1]![1].body as string).source_info).toEqual({
      source: "FILE_UPLOAD",
      video_size: 10,
      chunk_size: 10,
      total_chunk_count: 1,
    });
    const headers = calls[2]![1].headers as Record<string, string>;
    expect(headers).toMatchObject({ "Content-Type": "video/mp4", "Content-Range": "bytes 0-9/10" });
    expect(JSON.stringify([calls[0], headers])).not.toContain("act.secret");
    vi.unstubAllGlobals();
  });

  it("refuses what is not a video file before telling TikTok", async () => {
    const cases: Array<[string, Response]> = [
      ["https://files.test/page", video({ "content-type": "text/html" })],
      ["https://files.test/a.mp4", new Response("no", { status: 404 })],
      ["https://files.test/a.mp4", video({ "content-type": "video/mp4", "content-length": "64000001" })],
      ["https://files.test/a.mp4", video({ "content-type": "video/mp4", "content-length": "0" })],
    ];
    for (const [url, response] of cases) {
      const { result, calls } = await run("tiktok_upload_draft", { video_url: url }, response);
      expect(result.ok).toBe(false);
      expect(calls).toHaveLength(1);
    }
    const insecure = await run("tiktok_upload_draft", { video_url: "http://files.test/a.mp4" });
    expect([insecure.result.ok, insecure.calls.length]).toEqual([false, 0]);
  });
});

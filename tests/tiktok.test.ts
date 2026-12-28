import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AddTool } from "../src/mcp/service";
import { authorizeMcp } from "../src/oauth/mcp-auth";
import { seal, unseal } from "../src/oauth/seal";
import { handleOAuth } from "../src/oauth/server";
import { DISCORD, TIKTOK } from "../src/services";
import { TiktokClient } from "../src/tiktok/client";
import { md5Hex } from "../src/tiktok/md5";
import { signRequest } from "../src/tiktok/sign";

const KEY = btoa("k".repeat(32));
const BASE = "https://mcp.test";
const REDIRECT = "http://localhost:5000/callback";
const VERIFIER = "v".repeat(43);
const CHALLENGE = Buffer.from(
  await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER)),
).toString("base64url");

const SESSION_COOKIES = "sessionid=abc123secret; sid_tt=abc123secret; ttwid=tw123; msToken=ms123";
const SESSION = JSON.stringify({
  v: 1,
  cookies: { sessionid: "abc123secret", sid_tt: "abc123secret", ttwid: "tw123", msToken: "ms123", tt_csrf_token: "csrf" },
  deviceId: "7724136730441745942",
  region: "HU",
  odinId: "7724136730441745943",
  csrfToken: "csrf",
  abTest: "1,2,3",
  verifyFp: "verify_test",
  username: "beni",
  userId: "42",
  displayName: "Beni",
  avatar: "https://a",
  secUid: "MS4wLjABAAAAsec",
});

function pageWithContext(context: Record<string, unknown>): Response {
  const html = `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
    __DEFAULT_SCOPE__: { "webapp.app-context": context },
  })}</script></html>`;
  const headers = new Headers({ "content-type": "text/html" });
  headers.append("set-cookie", "ttwid=tw123; Path=/; Domain=.tiktok.com");
  headers.append("set-cookie", "tt_csrf_token=csrf; Path=/; Domain=.tiktok.com");
  return new Response(html, { status: 200, headers });
}

function profilePage(): Response {
  const userInfo = {
    user: { id: "42", uniqueId: "beni", nickname: "Beni", secUid: "MS4wLjABAAAAsec", avatarLarger: "https://a" },
    stats: { followerCount: 5, videoCount: 2 },
  };
  const html = `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
    __DEFAULT_SCOPE__: { "webapp.user-detail": { userInfo } },
  })}</script></html>`;
  return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
}

function accountInfo(): Response {
  return Response.json({
    message: "success",
    data: { user_id_str: "42", username: "beni", screen_name: "Beni", avatar_url: "https://a" },
  });
}

let answers: Response[];
let sent: Array<{ url: string; init: RequestInit }>;
const upstream = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
  sent.push({ url: String(input), init });
  const next = answers.shift();
  if (!next) throw new Error("network down");
  return next;
}) as unknown as typeof fetch;

async function call(path: string, init?: RequestInit, env: object = {}): Promise<Response> {
  const response = await handleOAuth(new Request(BASE + path, init), KEY, upstream, env);
  if (!response) throw new Error(`not handled: ${path}`);
  return response;
}
const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });
const form = (body: Record<string, string>): RequestInit => ({
  method: "POST",
  body: new URLSearchParams(body).toString(),
});

async function startOAuth() {
  const registered = await call("/tiktok/register", json({ redirect_uris: [REDIRECT] }));
  const { client_id: clientId } = (await registered.json()) as { client_id: string };
  return { clientId, signIn: { client_id: clientId, redirect_uri: REDIRECT, state: "xyz", code_challenge: CHALLENGE, code_challenge_method: "S256" } };
}

beforeEach(() => {
  vi.useRealTimers();
  answers = [];
  sent = [];
});

describe("TikTok sign-in", () => {
  it("offers refresh only where it exists, and no longer requires client key or secret", async () => {
    const grants = async (id: string) =>
      ((await (await call(`/.well-known/oauth-authorization-server/${id}`)).json()) as any).grant_types_supported;
    expect(await grants("tiktok")).toContain("refresh_token");
    expect(await grants("discord")).not.toContain("refresh_token");
  });

  it("accepts pasted cookies, checks them with TikTok and hands MCP a sealed session", async () => {
    answers = [accountInfo()];
    const { clientId, signIn } = await startOAuth();
    const approved = await call(
      "/api/oauth/approve",
      json({ service: "tiktok", ...signIn, credential: SESSION_COOKIES }),
    );
    expect(approved.status).toBe(200);
    const target = new URL(((await approved.json()) as { redirect_to: string }).redirect_to);
    expect(sent[0]!.url).toContain("/passport/web/account/info/");
    const code = target.searchParams.get("code")!;
    const issued = await call(
      "/tiktok/token",
      form({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        redirect_uri: REDIRECT,
        code_verifier: VERIFIER,
      }),
    );
    const body = (await issued.json()) as Record<string, any>;
    expect(body.expires_in).toBeGreaterThan(1000);
    expect(JSON.stringify(body)).not.toContain("abc123secret");
    const mcp = new Request(`${BASE}/tiktok/mcp`, { method: "POST", headers: { Authorization: `Bearer ${body.access_token}` } });
    answers = [accountInfo()];
    const auth = await authorizeMcp(mcp, KEY, TIKTOK, upstream);
    if ("response" in auth) throw new Error("expected auth");
    expect(JSON.parse(auth.token)).toMatchObject({ username: "beni", userId: "42" });
    expect("response" in (await authorizeMcp(mcp, KEY, DISCORD))).toBe(true);
  });

  it("accepts a DevTools Copy as cURL command and extracts its Cookie header", async () => {
    answers = [accountInfo()];
    const { signIn } = await startOAuth();
    const curl =
      "curl 'https://www.tiktok.com/foryou' -H 'cookie: sessionid=abc123secret; sid_tt=abc123secret; ttwid=tw123' -H 'user-agent: Mozilla/5.0' --compressed";
    const approved = await call("/api/oauth/approve", json({ service: "tiktok", ...signIn, credential: curl }));
    expect(approved.status).toBe(200);
    const target = new URL(((await approved.json()) as { redirect_to: string }).redirect_to);
    expect(target.searchParams.get("code")).toBeTruthy();
  });

  it("refreshes the sealed session and rejects bad cookies", async () => {
    answers = [accountInfo()];
    const { clientId, signIn } = await startOAuth();
    const approved = await call(
      "/api/oauth/approve",
      json({ service: "tiktok", ...signIn, credential: SESSION_COOKIES }),
    );
    const target = new URL(((await approved.json()) as { redirect_to: string }).redirect_to);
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
    const body = (await issued.json()) as Record<string, any>;
    answers = [accountInfo()];
    const refreshed = await call(
      "/tiktok/token",
      form({ grant_type: "refresh_token", client_id: clientId, refresh_token: body.refresh_token }),
    );
    expect(refreshed.status).toBe(200);

    // A session TikTok no longer accepts ends the MCP sign-in on refresh (the client drops its tokens).
    answers = [Response.json({ message: "error" }, { status: 401 })];
    const dead = await call(
      "/tiktok/token",
      form({ grant_type: "refresh_token", client_id: clientId, refresh_token: body.refresh_token }),
    );
    expect(dead.status).toBe(400);
    expect(((await dead.json()) as { error: string }).error).toBe("invalid_grant");

    // A temporary TikTok outage must not sign the user out.
    answers = [Response.json({ message: "error" }, { status: 503 })];
    const offline = await call(
      "/tiktok/token",
      form({ grant_type: "refresh_token", client_id: clientId, refresh_token: body.refresh_token }),
    );
    expect(offline.status).toBe(503);
    expect(((await offline.json()) as { error: string }).error).toBe("temporarily_unavailable");

    answers = [Response.json({ message: "error" }, { status: 401 })];
    const bad = await call(
      "/api/oauth/approve",
      json({ service: "tiktok", ...signIn, credential: "sessionid=expired" }),
    );
    expect(bad.status).toBe(401);
    expect(JSON.stringify(await bad.json())).not.toContain("expired");
  });

  it("answers 401 when TikTok has already ended the session behind a sealed token", async () => {
    const access = `dmcp_${await seal(KEY, "access:tiktok", { t: SESSION, e: Date.now() + 60_000 })}`;
    const mcp = new Request(`${BASE}/tiktok/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${access}` },
    });

    answers = [Response.json({ message: "error" }, { status: 401 })];
    const rejected = await authorizeMcp(mcp, KEY, TIKTOK, upstream);
    if (!("response" in rejected)) throw new Error("expected a rejection");
    expect(rejected.response.status).toBe(401);
    expect(rejected.response.headers.get("WWW-Authenticate")).toContain('error="invalid_token"');

    answers = [Response.json({ message: "error" }, { status: 503 })];
    const kept = await authorizeMcp(mcp, KEY, TIKTOK, upstream);
    if ("response" in kept) throw new Error("a temporary outage must not sign the user out");
    expect(JSON.parse(kept.token)).toMatchObject({ username: "beni" });
  });

  describe("with a QR code", () => {
    const qrResponse = (token = "qr-token") =>
      Response.json({
        message: "success",
        data: {
          token,
          qrcode_index_url: `https://www.tiktok.com/passport/web/scan_index/?aid=1459&hide_nav_bar=1&next_url=https%3A%2F%2Fwww.tiktok.com%2Fpassport%2Fweb%2Fscan_qrcode%2F&token=${token}`,
          ttwid_migration_ticket: "ttwid-ticket-1",
          expire_time: Math.floor(Date.now() / 1000) + 120,
        },
      });
    const shortenResponse = () =>
      Response.json({ code: 0, data: [{ status: "success", short_url: "https://www.tiktok.com/t/TEST/123/" }] });
    const stateOf = async (id: string) => {
      const pending = await unseal<{ q: string }>(KEY, "qr:tiktok", id);
      return JSON.parse(Buffer.from(pending!.q.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as {
        clientSecret: string;
        ttwidMigrationTicket: string;
      };
    };

    async function startQr() {
      const { clientId, signIn } = await startOAuth();
      answers = [
        pageWithContext({ wid: "7724136730441745942", region: "HU", odinId: "7724136730441745943", csrfToken: "csrf" }),
        qrResponse(),
        shortenResponse(),
      ];
      const response = await call("/api/oauth/qr/start", json({ service: "tiktok", ...signIn }));
      const data = (await response.json()) as Record<string, any>;
      return { clientId, response, data };
    }
    const status = async (id: string, code?: string) =>
      (await (
        await call("/api/oauth/qr/status", json({ service: "tiktok", id, ...(code ? { code } : {}) }))
      ).json()) as Record<string, any>;

    it("starts a signed TikTok QR session without any app key", async () => {
      const { response, data } = await startQr();
      expect(response.status).toBe(200);
      expect(data.qr_svg).toContain("<svg");
      expect(JSON.stringify(data)).not.toMatch(/qr-token/);
      const qrCall = sent.find((entry) => entry.url.includes("/passport/web/get_qrcode/"))!;
      expect(qrCall).toBeTruthy();
      expect(qrCall.url).toContain("X-Dynosaur=");
      expect(qrCall.url).toContain("X-Gnarly=");
      expect(qrCall.url).toContain("X-Bogus=1");
      expect(qrCall.url).toContain("unified_sdk=1");
      expect(qrCall.url).toContain("sdk_version=%221.0.19%22");
      expect(qrCall.url).toContain("browser_name=Mozilla");
      expect(qrCall.url).not.toContain("client_secret");
      const shortenCall = sent.find((entry) => entry.url.includes("/shorten/"))!;
      expect(shortenCall).toBeTruthy();
      const state = await stateOf(data.id);
      expect(state.clientSecret).toMatch(/^[0-9A-Z]{8}$/);
      expect(state.ttwidMigrationTicket).toBe("ttwid-ticket-1");
      const targets = new URLSearchParams(String(shortenCall.init.body)).get("targets") ?? "";
      const targetUrl = new URL(targets);
      expect(targetUrl.searchParams.get("app_type")).toBe("m");
      expect(targetUrl.searchParams.get("next_url")).toBe(
        `https://www.tiktok.com/passport/web/scan_qrcode/?client_secret=${state.clientSecret}`,
      );
      const ticket = await unseal<{ n: string }>(KEY, "qr:tiktok", data.id);
      expect(ticket?.n).toBeTruthy();
    });

    it("shows pending, scanned, then delivers the confirmed TikTok session", async () => {
      const { clientId, data } = await startQr();
      const { clientSecret } = await stateOf(data.id);
      answers = [Response.json({ message: "success", data: { status: "new" } })];
      expect(await status(data.id)).toEqual({ status: "pending" });
      answers = [Response.json({ message: "success", data: { status: "scanned", client_secret: clientSecret } })];
      expect(await status(data.id)).toEqual({ status: "scanned" });

      const confirmed = new Response(
        JSON.stringify({ message: "success", data: { status: "confirmed", client_secret: clientSecret, redirect_url: "https://www.tiktok.com" } }),
        {
        status: 200,
        headers: { "content-type": "application/json" },
      });
      confirmed.headers.append("set-cookie", "sessionid=abc123secret; Path=/; Domain=.tiktok.com");
      confirmed.headers.append("set-cookie", "sid_tt=abc123secret; Path=/; Domain=.tiktok.com");
      answers = [confirmed, accountInfo()];
      const ready = await status(data.id);
      expect(ready).toMatchObject({ status: "ready", account: { name: "Beni", detail: "@beni", avatar: "https://a" } });
      const statusCall = sent.filter((entry) => entry.url.includes("/check_qrconnect/")).at(-1)!;
      expect(statusCall.url.startsWith("https://www.tiktok.com/passport/web/check_qrconnect/")).toBe(true);
      expect(statusCall.url).toContain("unified_sdk=1");
      expect((statusCall.init.headers as Record<string, string>)["x-tt-passport-ttwid-ticket"]).toBe("ttwid-ticket-1");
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
      const mcp = new Request(`${BASE}/tiktok/mcp`, { method: "POST", headers: { Authorization: `Bearer ${access_token}` } });
      answers = [accountInfo()];
      const auth = await authorizeMcp(mcp, KEY, TIKTOK, upstream);
      if ("response" in auth) throw new Error("expected auth");
      expect(JSON.parse(auth.token).cookies.sessionid).toBe("abc123secret");
    });

    it("follows redirect_url after confirmation to collect the session cookies", async () => {
      const { data } = await startQr();
      const { clientSecret } = await stateOf(data.id);
      const redirectUrl = "https://www.tiktok.com/passport/web/redirect_after_confirm/?x=1";
      const hop = new Response(null, {
        status: 302,
        headers: { location: "https://www.tiktok.com/passport/web/final" },
      });
      hop.headers.append("set-cookie", "sessionid=abc123secret; Path=/; Domain=.tiktok.com");
      hop.headers.append("set-cookie", "sid_tt=abc123secret; Path=/; Domain=.tiktok.com");
      const final = new Response("<html>ok</html>", { status: 200, headers: { "content-type": "text/html" } });
      answers = [
        Response.json({ message: "success", data: { status: "confirmed", client_secret: clientSecret, redirect_url: redirectUrl } }),
        hop,
        final,
        accountInfo(),
      ];
      const ready = await status(data.id);
      expect(ready).toMatchObject({ status: "ready", account: { name: "Beni", detail: "@beni" } });
      expect(sent.some((entry) => entry.url === redirectUrl)).toBe(true);
      expect(sent.some((entry) => entry.url === "https://www.tiktok.com/passport/web/final")).toBe(true);
    });

    it("accepts a sessionid field in the confirmed answer", async () => {
      const { data } = await startQr();
      const { clientSecret } = await stateOf(data.id);
      answers = [
        Response.json({ message: "success", data: { status: "confirmed", client_secret: clientSecret, sessionid: "abc123secret" } }),
        accountInfo(),
      ];
      const ready = await status(data.id);
      expect(ready).toMatchObject({ status: "ready", account: { name: "Beni" } });
    });

    it("rejects a confirmation whose client_secret does not match the QR", async () => {
      const { data } = await startQr();
      answers = [
        Response.json({ message: "success", data: { status: "confirmed", client_secret: "WRONG123", sessionid: "abc123secret" } }),
      ];
      const rejected = await status(data.id);
      expect(rejected.status).toBe("expired");
      expect(rejected.error).toContain("could not be verified");
    });

    it("handles TikTok identity verification (2135) with a code step", async () => {
      const { data } = await startQr();
      const { clientSecret } = await stateOf(data.id);
      const idv = Response.json(
        { message: "error", data: { error_code: 2135, description: "Verify it's you" } },
        {
          headers: {
            "x-tt-verify-idv-decision-conf": JSON.stringify({
              passport_ticket: "pt-1",
              extra: [
                { type: 3, pseudo_id: "OTHER", info: "" },
                { type: 2, pseudo_id: "PID123", info: "b***8@gmail.com" },
              ],
            }),
          },
        },
      );
      answers = [idv, Response.json({ message: "success" })];
      const first = await status(data.id);
      expect(first).toMatchObject({ status: "verify", id: expect.any(String) });
      expect(first.message).toContain("b***8@gmail.com");
      const sendCall = sent.filter((entry) => entry.url.includes("/passport/aaas/authenticate/")).at(-1)!;
      const sendBody = new URLSearchParams(String(sendCall.init.body));
      expect(sendBody.get("action")).toBe("3");
      expect(sendBody.get("challenge_type")).toBe("2");
      expect(sendBody.get("passport_ticket")).toBe("pt-1");
      expect(sendBody.get("pseudo_id")).toBe("PID123");

      const confirmed = new Response(
        JSON.stringify({ message: "success", data: { status: "confirmed", client_secret: clientSecret } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
      confirmed.headers.append("set-cookie", "sessionid=abc123secret; Path=/; Domain=.tiktok.com");
      confirmed.headers.append("set-cookie", "sid_tt=abc123secret; Path=/; Domain=.tiktok.com");
      answers = [
        Response.json({ message: "success" }),
        confirmed,
        accountInfo(),
      ];
      const verified = (await (
        await call("/api/oauth/qr/status", json({ service: "tiktok", id: first.id, code: "123456" }))
      ).json()) as Record<string, any>;
      expect(verified).toMatchObject({ status: "ready", account: { name: "Beni", detail: "@beni" } });
      const submitCall = sent.filter((entry) => entry.url.includes("/passport/aaas/authenticate/")).at(-1)!;
      const submitBody = new URLSearchParams(String(submitCall.init.body));
      expect(submitBody.get("action")).toBe("4");
      expect(submitBody.get("code")).toBe("313233343536");
    });

    it("keeps the verification step when the code is wrong", async () => {
      const { data } = await startQr();
      const idv = Response.json(
        { message: "error", data: { error_code: 2135 } },
        {
          headers: {
            "x-tt-verify-idv-decision-conf": JSON.stringify({
              passport_ticket: "pt-1",
              extra: [{ type: 2, pseudo_id: "PID123", info: "b***8@gmail.com" }],
            }),
          },
        },
      );
      answers = [idv, Response.json({ message: "success" })];
      const first = await status(data.id);
      answers = [Response.json({ message: "error", data: { description: "Wrong code" } })];
      const retry = await status(first.id, "000000");
      expect(retry).toMatchObject({ status: "verify", message: expect.stringContaining("not accepted") });
    });

    it("treats rate-limit answers as pending and refuses an unanswered confirmation", async () => {
      const { data } = await startQr();
      answers = [Response.json({ message: "error", data: { error_code: 7, description: "Too many" } })];
      expect(await status(data.id)).toEqual({ status: "pending" });
      answers = [Response.json({ message: "success", data: { status: "expired" } })];
      expect((await status(data.id)).status).toBe("expired");
      expect((await status("junk")).error).toBeTruthy();
      expect((await status("junk")).status).toBeUndefined();

      const { data: second } = await startQr();
      // confirmed without any session cookie must not hand over a broken login
      answers = [Response.json({ message: "success", data: { status: "confirmed" } })];
      const failed = await status(second.id);
      expect(failed.status).toBe("expired");
      expect(failed.error).toContain("did not hand over a session");
    });

    it("reports a missing QR start as 503", async () => {
      const { signIn } = await startOAuth();
      answers = [pageWithContext({ wid: "1", region: "HU", csrfToken: "c" }), Response.json({ message: "error" })];
      answers.push(Response.json({ message: "error" }));
      const response = await call("/api/oauth/qr/start", json({ service: "tiktok", ...signIn }));
      expect(response.status).toBe(503);
    });
  });
});

describe("TikTok signing", () => {
  it("computes MD5 and signs requests with all four parameters", () => {
    expect(md5Hex("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(md5Hex("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
    const signed = signRequest([["aid", "1988"], ["count", "2"]], {
      userAgent: "Mozilla/5.0 test",
      msToken: "ms",
      envCode: 65,
      ubCode: 8,
    });
    expect(signed.query).toContain("X-Dynosaur=");
    expect(signed.query).toContain("X-Gnarly=");
    expect(signed.query).toContain("X-Bogus=1");
    expect(signed.query).toContain("msToken=ms");
    expect(signed.parameters["X-Dynosaur"]!.length).toBeGreaterThan(100);
    expect(signed.parameters["X-Gnarly"]!.length).toBeGreaterThan(100);
  });
});

describe("TikTok tools", () => {
  const tools = new Map<string, any>();
  const add: AddTool<TiktokClient> = (tool) => void tools.set(tool.name, tool);
  for (const register of TIKTOK.tools) register(add);

  async function run(name: string, args: object, ...responses: Response[]) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push({ url: String(input), init });
      const next = responses.shift();
      if (!next) throw new Error("network down");
      return next;
    });
    const tool = tools.get(name);
    const result = await tool.handler(tool.inputSchema.parse(args), new TiktokClient(SESSION, fetchImpl as never));
    return { result, calls };
  }

  it("registers the complete TikTok tool set with unique names", () => {
    expect(tools.size).toBe(25);
    for (const name of [
      "tiktok_get_profile",
      "tiktok_get_user",
      "tiktok_list_videos",
      "tiktok_list_user_videos",
      "tiktok_get_video",
      "tiktok_get_videos",
      "tiktok_get_transcript",
      "tiktok_get_feed",
      "tiktok_like_video",
      "tiktok_favorite_video",
      "tiktok_follow_user",
      "tiktok_list_comments",
      "tiktok_post_comment",
      "tiktok_delete_comment",
      "tiktok_like_comment",
      "tiktok_delete_video",
      "tiktok_set_video_visibility",
      "tiktok_list_conversations",
      "tiktok_get_messages",
      "tiktok_send_message",
      "tiktok_mark_conversation_read",
      "tiktok_react_message",
      "tiktok_studio_videos",
      "tiktok_upload_video",
      "tiktok_api_request",
    ]) {
      expect(tools.has(name), `missing tool ${name}`).toBe(true);
    }
  });

  it("reads the profile from the public page and lists own videos with signed params", async () => {
    const profile = await run("tiktok_get_profile", {}, profilePage());
    expect(profile.result.ok).toBe(true);
    expect(profile.result.data.user.uniqueId).toBe("beni");

    const listed = await run("tiktok_list_videos", { max_count: 5, cursor: 7 }, Response.json({ itemList: [], hasMore: false }));
    expect(listed.result).toEqual({ ok: true, data: { itemList: [], hasMore: false } });
    const url = new URL(listed.calls[0]!.url);
    expect(url.origin + url.pathname).toBe("https://www.tiktok.com/api/post/item_list/");
    expect(url.searchParams.get("secUid")).toBe("MS4wLjABAAAAsec");
    expect(url.searchParams.get("count")).toBe("5");
    expect(url.searchParams.get("cursor")).toBe("7");
    expect(url.searchParams.get("X-Bogus")).toBe("1");
    expect(url.searchParams.get("X-Dynosaur")).toBeTruthy();
    expect(url.searchParams.get("X-Gnarly")).toBeTruthy();
    expect(listed.calls[0]!.init.headers).toMatchObject({ Cookie: expect.stringContaining("sessionid=abc123secret") });
  });

  it("gets a video and extracts its transcript", async () => {
    const detail = {
      itemInfo: {
        itemStruct: {
          id: "7654",
          desc: "hello",
          video: {
            subtitleInfos: [{ Format: "webvtt", LanguageCodeName: "eng-US", Source: "ASR", Url: "https://v.tt/cc.vtt" }],
          },
        },
      },
    };
    const got = await run("tiktok_get_video", { video_id: "7654" }, Response.json(detail));
    expect(got.result.ok).toBe(true);
    expect(got.result.data.id).toBe("7654");

    const transcript = await run(
      "tiktok_get_transcript",
      { video_id: "7654" },
      Response.json(detail),
      new Response("WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello world\n", { status: 200 }),
    );
    expect(transcript.result).toEqual({
      ok: true,
      data: { video_id: "7654", language: "eng-US", source: "ASR", text: "Hello world" },
    });
  });

  it("likes a video and hides cookie values from errors", async () => {
    const liked = await run("tiktok_like_video", { video_id: "123" }, Response.json({ status_code: 0 }));
    expect(liked.result.ok).toBe(true);
    const url = new URL(liked.calls[0]!.url);
    expect(url.pathname).toBe("/api/commit/item/digg/");
    expect(url.searchParams.get("aweme_id")).toBe("123");
    expect(url.searchParams.get("type")).toBe("1");
    expect(liked.calls[0]!.init.method).toBe("POST");

    const failed = await run(
      "tiktok_get_profile",
      {},
      Response.json({ message: "bad abc123secret" }, { status: 401 }),
    );
    expect(failed.result.ok).toBe(false);
    expect(failed.result.result.content[0].text).not.toContain("abc123secret");
  });

  it("uses the region-specific IM API host from api-domains", async () => {
    const html = `<html><script id="api-domains" type="application/json">${JSON.stringify({ imApi: "https://im-api.tiktok.com" })}</script></html>`;
    const listed = await run(
      "tiktok_list_conversations",
      {},
      new Response(html, { headers: { "content-type": "text/html" } }),
      Response.json({ status_code: 7 }),
    );
    expect(listed.result.ok).toBe(false);
    expect(listed.calls[0]!.url).toBe("https://www.tiktok.com/explore");
    expect(listed.calls[1]!.url).toContain("https://im-api.tiktok.com/v2/message/get_by_user_init?");
  });

  it("reacts to an older message by index and reports rejected reactions", async () => {
    const varint = (value: bigint | number): number[] => {
      let v = typeof value === "bigint" ? value : BigInt(value);
      const out: number[] = [];
      do {
        const byte = Number(v & 127n);
        v >>= 7n;
        out.push(v ? byte | 128 : byte);
      } while (v);
      return out;
    };
    const int = (field: number, value: bigint | number) => [...varint((BigInt(field) << 3n) | 0n), ...varint(value)];
    const bytes = (field: number, value: string | number[]) => {
      const data = typeof value === "string" ? [...new TextEncoder().encode(value)] : value;
      return [...varint((BigInt(field) << 3n) | 2n), ...varint(data.length), ...data];
    };
    const imReply = (cmd: number, body: number[]) =>
      new Response(
        Uint8Array.from([...int(3, 0), ...bytes(6, bytes(cmd, body))]),
        { headers: { "content-type": "application/x-protobuf" } },
      );
    const message = [
      ...bytes(1, "0:1:6670757514403561477:7070527906775155717"),
      ...int(3, 7634984296205895190n),
      ...int(4, 1777658311391459n),
      ...int(5, 7570994008601248022n),
      ...int(6, 8),
      ...int(7, 6670757514403561477n),
      ...bytes(8, JSON.stringify({ itemId: "7631190702139002119" })),
      ...int(10, 1760000000000000n),
    ];
    const imApiPage = `<script id="api-domains" type="application/json">${JSON.stringify({ imApi: "https://im-api.tiktok.com" })}</script>`;
    const args = {
      conversation_id: "0:1:6670757514403561477:7070527906775155717",
      conversation_short_id: "7570994008601248022",
      server_message_id: "7634984296205895190",
      emoji: "❤️",
      index: "1777658311391459",
    };

    const ok = await run(
      "tiktok_react_message",
      args,
      new Response(imApiPage, { headers: { "content-type": "text/html" } }),
      imReply(301, bytes(1, message)),
      imReply(705, int(1, 0)),
    );
    expect(ok.result).toEqual({ ok: true, data: { ok: true, status: 0 } });
    expect(ok.calls[1]!.url).toContain("https://im-api.tiktok.com/v1/message/get_by_conversation?");
    expect(ok.calls[2]!.url).toContain("https://im-api.tiktok.com/v1/message/set_property?");

    const rejected = await run(
      "tiktok_react_message",
      args,
      new Response(imApiPage, { headers: { "content-type": "text/html" } }),
      imReply(301, bytes(1, message)),
      imReply(705, int(1, 2)),
    );
    expect(rejected.result.ok).toBe(false);
    expect(rejected.result.result.content[0].text).toContain("TikTok rejected the reaction (status 2)");
  });

  it("exposes the raw API escape hatch and blocks unsafe paths", async () => {
    const good = await run(
      "tiktok_api_request",
      { method: "GET", path: "/api/comment/list/", query: { aweme_id: "1", count: 5 }, from_page: "video" },
      Response.json({ comments: [] }),
    );
    expect(good.result).toEqual({ ok: true, data: { comments: [] } });
    const url = new URL(good.calls[0]!.url);
    expect(url.searchParams.get("aweme_id")).toBe("1");
    expect(url.searchParams.get("X-Dynosaur")).toBeTruthy();

    const bad = await run("tiktok_api_request", { method: "GET", path: "https://evil.example/x" });
    expect(bad.result.ok).toBe(false);
    expect(bad.calls).toHaveLength(0);
  });
});

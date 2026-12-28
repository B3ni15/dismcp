import { beforeEach, describe, expect, it, vi } from "vitest";
import nacl from "tweetnacl";
import { blake2b } from "blakejs";
import type { AddTool } from "../src/mcp/service";
import { authorizeMcp } from "../src/oauth/mcp-auth";
import { seal } from "../src/oauth/seal";
import { handleOAuth } from "../src/oauth/server";
import { INSTAGRAM } from "../src/services";
import { InstagramClient, normalizeMediaId } from "../src/instagram/client";
import { encryptPassword, parseEncryptionKey } from "../src/instagram/crypto";
import { passwordLogin, twoFactorLogin } from "../src/instagram/login";
import { parseSession } from "../src/instagram/session";

const KEY = btoa("k".repeat(32));
const BASE = "https://mcp.test";
const REDIRECT = "http://localhost:5000/callback";
const VERIFIER = "v".repeat(43);
const CHALLENGE = Buffer.from(
  await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER)),
).toString("base64url");

const SESSION_COOKIES =
  "sessionid=igsecret123; ds_user_id=42; csrftoken=csrf123; mid=mid123; ig_did=did123";
const SESSION = JSON.stringify({
  v: 1,
  cookies: {
    sessionid: "igsecret123",
    ds_user_id: "42",
    csrftoken: "csrf123",
    mid: "mid123",
  },
  csrfToken: "csrf123",
  username: "beni",
  userId: "42",
  displayName: "Beni",
  avatar: "https://scontent.cdninstagram.com/avatar.jpg",
});

function currentUser(user: Record<string, unknown> = {}): Response {
  return Response.json({
    status: "ok",
    user: {
      pk: 42,
      username: "beni",
      full_name: "Beni",
      profile_pic_url: "https://scontent.cdninstagram.com/avatar.jpg",
      ...user,
    },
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
  const registered = await call("/instagram/register", json({ redirect_uris: [REDIRECT] }));
  const { client_id: clientId } = (await registered.json()) as { client_id: string };
  return {
    clientId,
    signIn: {
      client_id: clientId,
      redirect_uri: REDIRECT,
      state: "xyz",
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
    },
  };
}

beforeEach(() => {
  vi.useRealTimers();
  answers = [];
  sent = [];
});

describe("Instagram password encryption", () => {
  it("seals an AES-GCM key to the login page public key and decrypts back to the password", async () => {
    const recipient = nacl.box.keyPair();
    const publicHex = Buffer.from(recipient.publicKey).toString("hex");
    const html = `<script>{"InstagramPasswordEncryption",[],{"key_id":"35","public_key":"${publicHex}","version":"10"}}</script>`;
    const key = parseEncryptionKey(html)!;
    expect(key).toEqual({ keyId: 35, publicKey: publicHex, version: 10 });

    const timestamp = "1700000000";
    const encrypted = await encryptPassword("hunter2", key, timestamp);
    expect(encrypted.startsWith(`#PWD_INSTAGRAM_BROWSER:10:${timestamp}:`)).toBe(true);
    const payload = Buffer.from(encrypted.split(":")[3]!, "base64");
    expect(payload[0]).toBe(1);
    expect(payload[1]).toBe(35);
    expect(payload.readUInt16LE(2)).toBe(80);
    const sealedKey = payload.subarray(4, 84);
    const tag = payload.subarray(84, 100);
    const ciphertext = payload.subarray(100);
    expect(ciphertext.length).toBe(Buffer.byteLength("hunter2"));

    // Open the sealed key exactly like Instagram's private key holder would.
    const ephemeralPublic = sealedKey.subarray(0, 32);
    const boxed = sealedKey.subarray(32);
    const nonce = blake2b(
      new Uint8Array([...ephemeralPublic, ...recipient.publicKey]),
      undefined,
      24,
    );
    const shared = nacl.box.before(ephemeralPublic, recipient.secretKey);
    const rawKey = nacl.box.open.after(boxed, nonce, shared);
    expect(rawKey).not.toBeNull();
    const aesKey = await crypto.subtle.importKey("raw", rawKey!, "AES-GCM", false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: new Uint8Array(12),
        additionalData: new TextEncoder().encode(timestamp),
        tagLength: 128,
      },
      aesKey,
      Buffer.concat([ciphertext, tag]),
    );
    expect(new TextDecoder().decode(plain)).toBe("hunter2");
  });
});

describe("Instagram sign-in", () => {
  it("offers refresh and accepts pasted cookies through OAuth", async () => {
    const grants = async (id: string) =>
      ((await (await call(`/.well-known/oauth-authorization-server/${id}`)).json()) as any)
        .grant_types_supported;
    expect(await grants("instagram")).toContain("refresh_token");

    answers = [currentUser()];
    const { clientId, signIn } = await startOAuth();
    const approved = await call(
      "/api/oauth/approve",
      json({ service: "instagram", ...signIn, credential: SESSION_COOKIES }),
    );
    expect(approved.status).toBe(200);
    const target = new URL(((await approved.json()) as { redirect_to: string }).redirect_to);
    expect(sent[0]!.url).toBe("https://www.instagram.com/api/v1/accounts/current_user/?edit=true");
    expect((sent[0]!.init.headers as Record<string, string>)["X-IG-App-ID"]).toBe("936619743392459");
    const code = target.searchParams.get("code")!;
    const issued = await call(
      "/instagram/token",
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
    expect(JSON.stringify(body)).not.toContain("igsecret123");
    const mcp = new Request(`${BASE}/instagram/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${body.access_token}` },
    });
    answers = [currentUser()];
    const auth = await authorizeMcp(mcp, KEY, INSTAGRAM, upstream);
    if ("response" in auth) throw new Error("expected auth");
    expect(JSON.parse(auth.token)).toMatchObject({ username: "beni", userId: "42" });

    answers = [currentUser()];
    const refreshed = await call(
      "/instagram/token",
      form({ grant_type: "refresh_token", client_id: clientId, refresh_token: body.refresh_token }),
    );
    expect(refreshed.status).toBe(200);
  });

  it("accepts a DevTools Copy as cURL command and rejects bad cookies", async () => {
    answers = [currentUser()];
    const { signIn } = await startOAuth();
    const curl =
      "curl 'https://www.instagram.com/' -H 'cookie: sessionid=igsecret123; csrftoken=csrf123; ds_user_id=42' -H 'user-agent: Mozilla/5.0' --compressed";
    const approved = await call("/api/oauth/approve", json({ service: "instagram", ...signIn, credential: curl }));
    expect(approved.status).toBe(200);

    answers = [Response.json({ message: "Please wait a few minutes", require_login: true, status: "fail" }, { status: 400 })];
    const bad = await call(
      "/api/oauth/approve",
      json({ service: "instagram", ...signIn, credential: "sessionid=expired-session" }),
    );
    // Instagram's "wait a few minutes" answer is treated as an outage, not a dead session.
    expect(bad.status).toBe(503);

    answers = [Response.json({ message: "login required" }, { status: 401 })];
    const rejected = await call(
      "/api/oauth/approve",
      json({ service: "instagram", ...signIn, credential: "sessionid=expired-session" }),
    );
    expect(rejected.status).toBe(401);
    expect(JSON.stringify(await rejected.json())).not.toContain("expired-session");
  });

  it("ends the MCP sign-in when Instagram rejects the session and keeps it during outages", async () => {
    const access = `dmcp_${await seal(KEY, "access:instagram", { t: SESSION, e: Date.now() + 60_000 })}`;
    const mcp = new Request(`${BASE}/instagram/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${access}` },
    });

    answers = [Response.json({ message: "error" }, { status: 401 })];
    const rejected = await authorizeMcp(mcp, KEY, INSTAGRAM, upstream);
    if (!("response" in rejected)) throw new Error("expected a rejection");
    expect(rejected.response.status).toBe(401);
    expect(rejected.response.headers.get("WWW-Authenticate")).toContain('error="invalid_token"');

    answers = [Response.json({ message: "error" }, { status: 503 })];
    const kept = await authorizeMcp(mcp, KEY, INSTAGRAM, upstream);
    if ("response" in kept) throw new Error("a temporary outage must not sign the user out");
    expect(JSON.parse(kept.token)).toMatchObject({ username: "beni" });
  });

  it("logs in with username and password using the encrypted envelope", async () => {
    const recipient = nacl.box.keyPair();
    const publicHex = Buffer.from(recipient.publicKey).toString("hex");
    const loginResponse = new Response(
      JSON.stringify({ authenticated: true, userId: "42", status: "ok" }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
    loginResponse.headers.append("set-cookie", "sessionid=igsecret123; Path=/; Domain=.instagram.com");
    loginResponse.headers.append("set-cookie", "ds_user_id=42; Path=/; Domain=.instagram.com");
    answers = [loginPage(publicHex), loginResponse, currentUser()];

    const result = await passwordLogin("beni", "hunter2", upstream);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("expected success");
    expect(result.account).toMatchObject({ name: "Beni", detail: "@beni" });
    const session = parseSession(result.credential);
    expect(session.cookies.sessionid).toBe("igsecret123");
    expect(session.userId).toBe("42");
    expect(session.username).toBe("beni");

    expect(sent[0]!.url).toBe("https://www.instagram.com/accounts/login/");
    const post = sent[1]!;
    expect(post.url).toBe("https://www.instagram.com/api/v1/web/accounts/login/ajax/");
    expect(post.init.method).toBe("POST");
    const headers = post.init.headers as Record<string, string>;
    expect(headers["X-CSRFToken"]).toBe("csrf123");
    expect(headers["X-IG-App-ID"]).toBe("936619743392459");
    expect(headers["X-Instagram-AJAX"]).toBe("1060928407");
    expect(headers["X-Web-Device-Id"]).toBe("11111111-2222-3333-4444-555555555555");
    const formBody = new URLSearchParams(String(post.init.body));
    expect(formBody.get("username")).toBe("beni");
    expect(formBody.get("enc_password")).toMatch(/^#PWD_INSTAGRAM_BROWSER:10:\d+:/);
    expect(formBody.get("enc_password")).not.toContain("hunter2");
    expect(formBody.get("requestUUID")).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent[2]!.url).toBe("https://www.instagram.com/api/v1/accounts/current_user/?edit=true");
  });

  it("handles the two-factor challenge and verifies the code", async () => {
    const recipient = nacl.box.keyPair();
    const publicHex = Buffer.from(recipient.publicKey).toString("hex");
    const challenge = Response.json(
      {
        message: "",
        two_factor_required: true,
        two_factor_info: {
          username: "beni",
          two_factor_identifier: "2fa-identifier",
          sms_two_factor_on: true,
          totp_two_factor_on: true,
          obfuscated_phone_number: "1234",
          obfuscated_phone_number_2: "+36 ** ***** **12",
        },
        status: "fail",
        error_type: "two_factor_required",
      },
      { status: 400 },
    );
    answers = [loginPage(publicHex), challenge];
    const first = await passwordLogin("beni", "hunter2", upstream);
    expect(first.status).toBe("two_factor");
    if (first.status !== "two_factor") throw new Error("expected two_factor");
    expect(first.twoFactorIdentifier).toBe("2fa-identifier");
    expect(first.totp).toBe(true);
    expect(first.sms).toBe(true);
    expect(first.maskedPhone).toContain("+36");
    expect(first.state.cookies.csrftoken).toBe("csrf123");

    const verified = new Response(JSON.stringify({ authenticated: true, userId: "42", status: "ok" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    verified.headers.append("set-cookie", "sessionid=igsecret123; Path=/; Domain=.instagram.com");
    verified.headers.append("set-cookie", "ds_user_id=42; Path=/; Domain=.instagram.com");
    sent = [];
    answers = [verified, currentUser()];
    const result = await twoFactorLogin(first.state, "123-456", upstream);
    expect(result.status).toBe("ok");
    const verifyCall = sent[0]!;
    expect(verifyCall.url).toBe("https://www.instagram.com/api/v1/web/accounts/login/ajax/two_factor/");
    const body = new URLSearchParams(String(verifyCall.init.body));
    expect(body.get("identifier")).toBe("2fa-identifier");
    expect(body.get("verificationCode")).toBe("123456");
    expect(body.get("username")).toBe("beni");
    // TOTP is enabled, so method 3 is chosen.
    expect(body.get("verification_method")).toBe("3");
    expect(body.get("queryParams")).toBe('{"next":"/"}');
  });

  const loginPage = (publicKeyHex: string): Response => {
    const html = `<script>{"InstagramPasswordEncryption",[],{"key_id":"35","public_key":"${publicKeyHex}","version":"10"}}</script><script>{"device_id":"11111111-2222-3333-4444-555555555555","rollout_hash":"1060928407"}</script>`;
    const headers = new Headers({ "content-type": "text/html" });
    headers.append("set-cookie", "csrftoken=csrf123; Path=/; Domain=.instagram.com");
    headers.append("set-cookie", "mid=mid123; Path=/; Domain=.instagram.com");
    return new Response(html, { status: 200, headers });
  };

  it("reports a bad password without leaking the password", async () => {
    const recipient = nacl.box.keyPair();
    const publicHex = Buffer.from(recipient.publicKey).toString("hex");
    answers = [
      loginPage(publicHex),
      Response.json({ authenticated: false, message: "The password you entered is incorrect.", error_type: "bad_password" }, { status: 400 }),
    ];
    const result = await passwordLogin("beni", "wrong-password-xyz", upstream);
    expect(result.status).toBe("error");
    if (result.status !== "error") throw new Error("expected error");
    expect(result.httpStatus).toBe(401);
    expect(result.error).toContain("Incorrect Instagram");
    expect(result.error).not.toContain("wrong-password-xyz");
  });
});

describe("Instagram tools", () => {
  const tools = new Map<string, any>();
  const add: AddTool<InstagramClient> = (tool) => void tools.set(tool.name, tool);
  for (const register of INSTAGRAM.tools) register(add);

  async function run(name: string, args: object, ...responses: Response[]) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push({ url: String(input), init });
      const next = responses.shift();
      if (!next) throw new Error("network down");
      return next;
    });
    const tool = tools.get(name);
    const result = await tool.handler(tool.inputSchema.parse(args), new InstagramClient(SESSION, fetchImpl as never));
    return { result, calls };
  }

  it("registers the complete Instagram tool set with unique names", () => {
    expect(tools.size).toBe(21);
    for (const name of [
      "instagram_get_profile",
      "instagram_get_user",
      "instagram_search_users",
      "instagram_get_hashtag",
      "instagram_list_user_media",
      "instagram_list_user_reels",
      "instagram_get_media",
      "instagram_get_feed",
      "instagram_list_stories",
      "instagram_like_media",
      "instagram_save_media",
      "instagram_follow_user",
      "instagram_list_followers",
      "instagram_list_following",
      "instagram_list_comments",
      "instagram_post_comment",
      "instagram_delete_comment",
      "instagram_list_conversations",
      "instagram_get_thread",
      "instagram_send_message",
      "instagram_api_request",
    ]) {
      expect(tools.has(name), `missing tool ${name}`).toBe(true);
    }
  });

  it("reads the profile, resolves usernames and lists media", async () => {
    const profile = await run(
      "instagram_get_profile",
      {},
      Response.json({ status: "ok", user: { pk: 42, username: "beni", full_name: "Beni" } }),
    );
    expect(profile.result).toEqual({
      ok: true,
      data: { pk: 42, username: "beni", full_name: "Beni" },
    });
    expect(profile.calls[0]!.url).toBe(
      "https://www.instagram.com/api/v1/accounts/current_user/?edit=true",
    );
    expect(profile.calls[0]!.init.headers).toMatchObject({
      "X-IG-App-ID": "936619743392459",
      "X-CSRFToken": "csrf123",
      Cookie: expect.stringContaining("sessionid=igsecret123"),
    });

    const media = await run(
      "instagram_list_user_media",
      { username: "@someone", count: 5, max_id: "page2" },
      Response.json({ status: "ok", data: { user: { id: "99", username: "someone", edge_owner_to_timeline_media: { edges: [] } } } }),
      Response.json({ status: "ok", items: [], more_available: false }),
    );
    expect(media.result).toEqual({ ok: true, data: { status: "ok", items: [], more_available: false } });
    expect(media.calls[0]!.url).toContain(
      "https://www.instagram.com/api/v1/users/web_profile_info/?username=someone",
    );
    const feedUrl = new URL(media.calls[1]!.url);
    expect(feedUrl.pathname).toBe("/api/v1/feed/user/99/");
    expect(feedUrl.searchParams.get("count")).toBe("5");
    expect(feedUrl.searchParams.get("max_id")).toBe("page2");
  });

  it("converts shortcodes to numeric media ids and likes with web headers", async () => {
    expect(normalizeMediaId("AAAB")).toBe("1");
    expect(normalizeMediaId("https://www.instagram.com/p/AAAB/")).toBe("1");
    expect(normalizeMediaId("12345")).toBe("12345");

    const got = await run("instagram_get_media", { media_id: "AAAB" }, Response.json({ status: "ok", items: [{ id: "1" }] }));
    expect(got.result.ok).toBe(true);
    expect(got.calls[0]!.url).toBe("https://www.instagram.com/api/v1/media/1/info/");

    const liked = await run("instagram_like_media", { media_id: "1" }, Response.json({ status: "ok" }));
    expect(liked.result.ok).toBe(true);
    expect(liked.calls[0]!.url).toBe("https://www.instagram.com/api/v1/web/likes/1/like/");
    expect(liked.calls[0]!.init.method).toBe("POST");
  });

  it("posts a comment, sends a DM and hides cookie values from errors", async () => {
    const commented = await run(
      "instagram_post_comment",
      { media_id: "1", text: "nice photo", reply_to_comment_id: "77" },
      Response.json({ status: "ok", comment: { text: "nice photo" } }),
    );
    expect(commented.result.ok).toBe(true);
    expect(commented.calls[0]!.url).toBe("https://www.instagram.com/api/v1/web/comments/1/add/");
    const commentBody = new URLSearchParams(String(commented.calls[0]!.init.body));
    expect(commentBody.get("comment_text")).toBe("nice photo");
    expect(commentBody.get("replied_to_comment_id")).toBe("77");
    expect(commentBody.get("_csrftoken")).toBe("csrf123");
    expect(commentBody.get("_uid")).toBe("42");

    const sentMessage = await run(
      "instagram_send_message",
      { thread_id: "340282366841710300949128176477298889213", text: "hello" },
      Response.json({ status: "ok", payload: { text: "hello" } }),
    );
    expect(sentMessage.result.ok).toBe(true);
    expect(sentMessage.calls[0]!.url).toBe(
      "https://www.instagram.com/api/v1/direct_v2/threads/broadcast/text/",
    );
    const dmBody = new URLSearchParams(String(sentMessage.calls[0]!.init.body));
    expect(dmBody.get("action")).toBe("send_item");
    expect(dmBody.get("text")).toBe("hello");
    expect(dmBody.get("thread_ids")).toBe('["340282366841710300949128176477298889213"]');

    const failed = await run(
      "instagram_get_profile",
      {},
      Response.json({ message: "bad igsecret123" }, { status: 401 }),
    );
    expect(failed.result.ok).toBe(false);
    expect(failed.result.result.content[0].text).not.toContain("igsecret123");

    const limited = await run(
      "instagram_get_profile",
      {},
      Response.json({ message: "Please wait a few minutes" }, { status: 429 }),
    );
    expect(limited.result.ok).toBe(false);
    expect(limited.result.result.content[0].text).toContain("rate limit");
  });

  it("exposes the raw API escape hatch with web or mobile headers and blocks unsafe paths", async () => {
    const good = await run(
      "instagram_api_request",
      { method: "GET", path: "/api/v1/users/web_profile_info/", query: { username: "instagram" } },
      Response.json({ data: { user: { id: "1" } } }),
    );
    expect(good.result.ok).toBe(true);
    const url = new URL(good.calls[0]!.url);
    expect(url.origin + url.pathname).toBe("https://www.instagram.com/api/v1/users/web_profile_info/");
    expect(url.searchParams.get("username")).toBe("instagram");

    const mobile = await run(
      "instagram_api_request",
      { method: "GET", path: "/api/v1/users/1/info/", host: "i.instagram.com" },
      Response.json({ status: "ok" }),
    );
    expect(mobile.result.ok).toBe(true);
    expect(mobile.calls[0]!.url).toBe("https://i.instagram.com/api/v1/users/1/info/");
    expect((mobile.calls[0]!.init.headers as Record<string, string>)["X-IG-App-ID"]).toBe("567067343352427");
    expect((mobile.calls[0]!.init.headers as Record<string, string>)["User-Agent"]).toContain("Instagram ");

    const bad = await run("instagram_api_request", { method: "GET", path: "https://evil.example/x" });
    expect(bad.result.ok).toBe(false);
    expect(bad.calls).toHaveLength(0);
  });
});

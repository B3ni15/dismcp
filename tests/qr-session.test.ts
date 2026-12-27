import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bytesToBase64 } from "../src/qr/crypto";
import { REMOTE_AUTH_GATEWAY_URL, REMOTE_AUTH_LOGIN_URL } from "../src/qr/gateway";

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));
const { QrSession } = await import("../src/qr/session");

class FakeSocket extends EventTarget {
  sent: Array<Record<string, string>> = [];
  accept() {}
  close() {}
  send(payload: string) {
    this.sent.push(JSON.parse(payload));
  }
  receive(message: object) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  }
  drop(code: number) {
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason: "" }));
  }
}

const USER = { id: "42", discriminator: "0", avatar: "abc", username: "beni" };

let socket: FakeSocket;
let answerLogin: (response: Response) => void;
let nextLogins: Response[];
let session: InstanceType<typeof QrSession>;
let encrypt: (text: string) => Promise<string>;

const call = async (path: string, method = "GET") =>
  (await (await session.fetch(new Request(`https://qr.internal${path}`, { method }))).json()) as Record<string, any>;

beforeEach(async () => {
  socket = new FakeSocket();
  nextLogins = [];
  const login = new Promise<Response>((resolve) => {
    answerLogin = resolve;
  });
  vi.stubGlobal("fetch", (url: string) => {
    if (url === REMOTE_AUTH_GATEWAY_URL) return Promise.resolve({ status: 101, webSocket: socket });
    if (url === REMOTE_AUTH_LOGIN_URL) return nextLogins.length ? Promise.resolve(nextLogins.shift()) : login;
    throw new Error(`unexpected fetch: ${url}`);
  });
  session = new QrSession({} as never, {} as never);

  const started = call("/start", "POST");
  await vi.waitFor(() => expect(session["ws"]).toBe(socket));
  socket.receive({ op: "hello", heartbeat_interval: 41_250, timeout_ms: 120_000 });
  await vi.waitFor(() => expect(socket.sent[0]?.op).toBe("init"));
  const spki = Buffer.from(socket.sent[0]!.encoded_public_key!, "base64");
  const key = await crypto.subtle.importKey("spki", spki, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  encrypt = async (text) =>
    bytesToBase64(new Uint8Array(await crypto.subtle.encrypt("RSA-OAEP", key, new TextEncoder().encode(text))));

  socket.receive({ op: "pending_remote_init", fingerprint: "fp" });
  expect((await started).status).toBe("pending");
  socket.receive({ op: "pending_ticket", encrypted_user_payload: await encrypt("42:0:abc:beni") });
  await vi.waitFor(async () => expect((await call("/status")).status).toBe("scanned"));
});

afterEach(async () => {
  await call("/cancel", "POST");
  vi.unstubAllGlobals();
});

const until = (status: string) =>
  vi.waitFor(async () => {
    const data = await call("/status");
    expect(data.status).toBe(status);
    return data;
  });

describe("QR session", () => {
  it("shows who scanned the code before the sign-in is confirmed", async () => {
    expect((await call("/status")).user).toEqual(USER);
  });

  it("finishes the sign-in when Discord closes the socket during the ticket exchange", async () => {
    socket.receive({ op: "pending_login", ticket: "t" });
    socket.drop(1000);
    expect((await call("/status")).status).toBe("scanned");

    answerLogin(Response.json({ encrypted_token: await encrypt("secret") }));
    expect(await until("ready")).toMatchObject({ token: "secret", user: USER });
    expect((await call("/status")).token).toBeUndefined();
  });

  it("reports a CAPTCHA with a stable code and none of the challenge data", async () => {
    socket.receive({ op: "pending_login", ticket: "t" });
    answerLogin(
      Response.json({ captcha_key: ["captcha-required"], captcha_sitekey: "site", captcha_rqtoken: "rq" }, { status: 400 }),
    );
    const data = await until("error");
    expect(data).toMatchObject({ error_code: "captcha_required", user: USER });
    expect(JSON.stringify(data)).not.toMatch(/sitekey|rqtoken|"site"|"rq"/);
  });

  it("passes on why Discord refused the ticket", async () => {
    socket.receive({ op: "pending_login", ticket: "t" });
    answerLogin(Response.json({ code: 50035, message: "Invalid Form Body" }, { status: 400 }));
    const data = await until("error");
    expect(data.error).toContain("HTTP 400: Invalid Form Body");
    expect(data.error_code).toBeUndefined();
  });

  it("waits out a short Discord rate limit, then finishes the sign-in", async () => {
    nextLogins = [Response.json({ message: "You are being rate limited.", retry_after: 0.2 }, { status: 429 })];
    answerLogin(Response.json({ encrypted_token: await encrypt("secret") }));
    socket.receive({ op: "pending_login", ticket: "t" });
    await vi.waitFor(async () => expect((await call("/status")).retry_at).toBeGreaterThan(Date.now()));
    expect((await call("/status")).status).toBe("scanned");
    const data = await vi.waitFor(async () => {
      const status = await call("/status");
      expect(status.status).toBe("ready");
      return status;
    }, 3000);
    expect(data.token).toBe("secret");
  });

  it("says how long to wait when the rate limit is long", async () => {
    socket.receive({ op: "pending_login", ticket: "t" });
    answerLogin(Response.json({ message: "You are being rate limited.", retry_after: 600 }, { status: 429 }));
    const data = await until("error");
    expect(data).toMatchObject({ error_code: "rate_limited", user: USER });
    expect(data.error).toContain("in 10 minutes");
  });

  it("does not bring back a session cancelled during the exchange", async () => {
    socket.receive({ op: "pending_login", ticket: "t" });
    await call("/cancel", "POST");
    answerLogin(Response.json({ encrypted_token: await encrypt("secret") }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await call("/status")).status).toBe("cancelled");
  });
});

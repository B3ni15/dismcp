import { DurableObject } from "cloudflare:workers";
import { renderSVG } from "uqr";
import { BROWSER_USER_AGENT, parseRetryAfterSeconds } from "../discord/client";
import type { Env } from "../env";
import {
  computeNonceProof,
  decryptPayload,
  decryptPayloadToText,
  generateRsaKeyPair,
  parseUserPayload,
  type DiscordUserPayload,
  type RsaKeyPair,
} from "./crypto";
import {
  REMOTE_AUTH_GATEWAY_URL,
  REMOTE_AUTH_LOGIN_URL,
  REMOTE_AUTH_ORIGIN,
  asFiniteNumber,
  asNonEmptyString,
  buildHeartbeatPayload,
  buildInitPayload,
  buildNonceProofPayload,
  buildQrUrl,
  parseExchangeResponse,
  parseGatewayMessage,
  type CaptchaChallenge,
  type GatewayMessage,
  type QrStatus,
} from "./gateway";

interface QrState {
  status: QrStatus;
  fingerprint?: string;
  qrUrl?: string;
  qrSvg?: string;
  user?: DiscordUserPayload;
  token?: string;
  error?: string;
  errorCode?: "captcha_required" | "rate_limited";
  /** Full CAPTCHA challenge, kept server-side until the browser sends an answer. */
  captcha?: CaptchaChallenge;
  /** When the ticket exchange is tried again after a Discord rate limit. */
  retryAt?: number;
  expiresAt?: number;
}

const MAX_QR_WAIT_MS = 20_000;
const MAX_SESSION_MS = 5 * 60_000;
const EXCHANGE_TIMEOUT_MS = 15_000;
const MAX_RATE_LIMIT_WAIT_MS = 90_000;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function describeWait(seconds: number | null): string {
  if (seconds === null) return "later";
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? "in a minute" : `in ${minutes} minutes`;
}

/**
 * Ephemeral Durable Object for one QR login attempt.
 *
 * It holds the Discord remote-auth WebSocket, the RSA key pair, and finally the
 * decrypted token only in memory. No Durable Object storage is ever written;
 * the token is returned to the polling browser at most once and then cleared.
 */
export class QrSession extends DurableObject<Env> {
  private state: QrState = { status: "starting" };
  private ws: WebSocket | null = null;
  private keys: RsaKeyPair | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private qrReady: (() => void) | null = null;
  private delivered = false;
  private exchanging = false;
  private ticket: string | null = null;
  private captchaBusy = false;

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/start" && request.method === "POST") return this.handleStart();
    if (url.pathname === "/status" && request.method === "GET") return this.handleStatus();
    if (url.pathname === "/captcha" && request.method === "POST") return this.handleCaptcha(request);
    if (url.pathname === "/cancel" && request.method === "POST") return this.handleCancel();
    return json({ error: "Not found" }, 404);
  }

  private snapshot(): Record<string, unknown> {
    const captcha = this.state.captcha;
    return {
      status: this.state.status,
      qr_url: this.state.qrUrl,
      qr_svg: this.state.qrSvg,
      user: this.state.user,
      error: this.state.error,
      error_code: this.state.errorCode,
      // rqtoken and session_id stay on the server; the widget only needs sitekey and rqdata.
      captcha: captcha
        ? {
            service: captcha.service,
            sitekey: captcha.sitekey,
            rqdata: captcha.rqdata,
            invisible: captcha.invisible,
          }
        : undefined,
      retry_at: this.state.retryAt,
      expires_at: this.state.expiresAt,
    };
  }

  private isTerminal(): boolean {
    return (
      this.state.status === "ready" ||
      this.state.status === "expired" ||
      this.state.status === "cancelled" ||
      this.state.status === "error"
    );
  }

  private notifyReady(): void {
    const resolve = this.qrReady;
    this.qrReady = null;
    resolve?.();
  }

  private clearTimers(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.expiryTimer !== null) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
  }

  private closeSocket(): void {
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close(1000, "dismcp session finished");
      } catch {
        // ignore close errors
      }
    }
  }

  private cleanup(): void {
    this.clearTimers();
    this.closeSocket();
    this.keys = null;
    this.ticket = null;
  }

  private send(payload: string): boolean {
    const ws = this.ws;
    if (!ws) return false;
    try {
      ws.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  private fail(message: string, errorCode?: QrState["errorCode"]): void {
    if (this.isTerminal()) return;
    this.state = {
      status: "error",
      error: message,
      errorCode,
      user: this.state.user,
      expiresAt: this.state.expiresAt,
    };
    this.cleanup();
    this.notifyReady();
  }

  private expire(message = "QR code expired. Generate a new one."): void {
    if (this.state.status !== "ready") {
      this.state = { status: "expired", error: message, expiresAt: this.state.expiresAt };
    }
    this.cleanup();
    this.notifyReady();
  }

  private reset(): void {
    this.cleanup();
    this.delivered = false;
    this.exchanging = false;
    this.captchaBusy = false;
    this.keys = null;
    this.state = { status: "starting" };
  }

  private async handleStart(): Promise<Response> {
    this.reset();
    const readyPromise = new Promise<void>((resolve) => {
      this.qrReady = resolve;
    });

    try {
      const response = await fetch(REMOTE_AUTH_GATEWAY_URL, {
        headers: {
          Upgrade: "websocket",
          Origin: REMOTE_AUTH_ORIGIN,
          "User-Agent": BROWSER_USER_AGENT,
        },
      });

      const ws = response.webSocket;
      if (!ws || response.status !== 101) {
        this.state = {
          status: "error",
          error: `Could not connect to the Discord remote-auth gateway (HTTP ${response.status}).`,
        };
        this.notifyReady();
        return json(this.snapshot());
      }

      this.ws = ws;
      ws.addEventListener("message", (event) => {
        void this.handleRawMessage(event.data);
      });
      ws.addEventListener("close", (event) => {
        this.handleClose(event.code, event.reason);
      });
      ws.addEventListener("error", () => {
        if (!this.exchanging) {
          this.fail("Discord remote-auth gateway WebSocket error.");
        }
      });
      ws.accept();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.state = {
        status: "error",
        error: `Could not reach the Discord remote-auth gateway: ${message}`,
      };
      this.notifyReady();
      return json(this.snapshot());
    }

    await Promise.race([readyPromise, wait(MAX_QR_WAIT_MS)]);
    return json(this.snapshot());
  }

  private async handleRawMessage(raw: unknown): Promise<void> {
    if (typeof raw !== "string") return;
    const message = parseGatewayMessage(raw);
    if (!message) return;
    try {
      await this.handleGatewayMessage(message);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.fail(`Discord login error: ${detail}`);
    }
  }

  private async handleGatewayMessage(message: GatewayMessage): Promise<void> {
    switch (message.op) {
      case "hello": {
        const heartbeatInterval = asFiniteNumber(message.heartbeat_interval, 41_250);
        const timeoutMs = Math.min(asFiniteNumber(message.timeout_ms, 120_000), MAX_SESSION_MS);
        this.state = { status: "starting", expiresAt: Date.now() + timeoutMs };
        this.expiryTimer = setTimeout(() => this.expire(), timeoutMs);
        this.startHeartbeats(heartbeatInterval);

        this.keys = await generateRsaKeyPair();
        this.send(buildInitPayload(this.keys.publicKeySpkiBase64));
        break;
      }

      case "nonce_proof": {
        const encryptedNonce = asNonEmptyString(message.encrypted_nonce);
        if (!encryptedNonce || !this.keys) throw new Error("Missing nonce proof data.");
        // The nonce is random binary data, not text: hash the decrypted bytes as-is.
        const nonceBytes = await decryptPayload(this.keys.privateKey, encryptedNonce);
        const proof = await computeNonceProof(nonceBytes);
        this.send(buildNonceProofPayload(proof));
        break;
      }

      case "pending_remote_init": {
        const fingerprint = asNonEmptyString(message.fingerprint);
        if (!fingerprint) throw new Error("Missing QR fingerprint.");
        const qrUrl = buildQrUrl(fingerprint);
        const qrSvg = renderSVG(qrUrl, {
          ecc: "L",
          border: 2,
          pixelSize: 8,
          whiteColor: "#ffffff",
          blackColor: "#0b0d17",
        });
        this.state = {
          status: "pending",
          fingerprint,
          qrUrl,
          qrSvg,
          expiresAt: this.state.expiresAt,
        };
        this.notifyReady();
        break;
      }

      case "pending_ticket": {
        const encryptedUser = asNonEmptyString(message.encrypted_user_payload);
        if (!encryptedUser || !this.keys) throw new Error("Missing user payload.");
        const payload = await decryptPayloadToText(this.keys.privateKey, encryptedUser);
        this.state.user = parseUserPayload(payload);
        this.state.status = "scanned";
        break;
      }

      case "pending_login": {
        const ticket = asNonEmptyString(message.ticket);
        if (!ticket) throw new Error("Missing login ticket.");
        await this.exchangeTicket(ticket);
        break;
      }

      case "heartbeat_ack":
        break;

      case "cancel": {
        this.state = {
          status: "cancelled",
          error: "Login was cancelled on the mobile device.",
          user: this.state.user,
          expiresAt: this.state.expiresAt,
        };
        this.cleanup();
        this.notifyReady();
        break;
      }
    }
  }

  private startHeartbeats(intervalMs: number): void {
    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
    const interval = Math.max(1000, Math.min(intervalMs, 60_000));
    this.heartbeatTimer = setInterval(() => {
      this.send(buildHeartbeatPayload());
    }, interval);
  }

  private postTicket(ticket: string, captchaKey?: string): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: "*/*",
      "Accept-Language": "en-US",
      "Content-Type": "application/json",
      Origin: REMOTE_AUTH_ORIGIN,
      Referer: "https://discord.com/login",
      "User-Agent": BROWSER_USER_AGENT,
      "X-Discord-Locale": "en-US",
    };
    const challenge = this.state.captcha;
    if (captchaKey && challenge) {
      headers["X-Captcha-Key"] = captchaKey;
      if (challenge.rqtoken) headers["X-Captcha-Rqtoken"] = challenge.rqtoken;
      if (challenge.sessionId) headers["X-Captcha-Session-Id"] = challenge.sessionId;
    }
    return fetch(REMOTE_AUTH_LOGIN_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({ ticket }),
      signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
    });
  }

  /** Keeps the session alive while the user solves a CAPTCHA. */
  private armExpiry(): void {
    if (this.expiryTimer !== null) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
    if (this.state.expiresAt === undefined) return;
    const delay = Math.max(0, this.state.expiresAt - Date.now());
    this.expiryTimer = setTimeout(() => this.expire(), delay);
  }

  private async exchangeTicket(ticket: string, captchaKey?: string): Promise<void> {
    const keys = this.keys;
    if (!keys) throw new Error("Encryption keys are not available.");
    // Discord may close the socket once it has sent the ticket; only the exchange counts from here.
    this.exchanging = true;
    this.ticket = ticket;
    this.clearTimers();
    const giveUpAt = Date.now() + MAX_RATE_LIMIT_WAIT_MS;
    let response: Response;
    let bodyText: string;
    for (;;) {
      response = await this.postTicket(ticket, captchaKey);
      bodyText = await response.text();
      if (response.status !== 429) break;

      const retryAfter = parseRetryAfterSeconds(bodyText, response.headers);
      const waitMs = Math.max(1000, Math.ceil((retryAfter ?? Infinity) * 1000));
      if (Date.now() + waitMs > giveUpAt) {
        this.fail(
          `Discord is limiting sign-ins from this server. Try again ${describeWait(retryAfter)}, or use the Token tab.`,
          "rate_limited",
        );
        return;
      }
      this.state.retryAt = Date.now() + waitMs;
      await wait(waitMs);
      if (this.isTerminal()) return;
      this.state.retryAt = undefined;
    }

    const { encryptedToken, captcha, detail } = parseExchangeResponse(bodyText);

    if (captcha) {
      this.state = {
        status: "captcha_required",
        captcha,
        user: this.state.user,
        expiresAt: this.state.expiresAt,
      };
      this.armExpiry();
      return;
    }
    if (!response.ok || !encryptedToken) {
      this.fail(`Discord refused the sign-in (HTTP ${response.status}${detail ? `: ${detail}` : ""}).`);
      return;
    }

    const token = await decryptPayloadToText(keys.privateKey, encryptedToken);
    if (this.isTerminal()) return;
    this.clearTimers();
    this.closeSocket();
    this.keys = null;
    this.ticket = null;
    this.state = {
      status: "ready",
      user: this.state.user,
      token,
      expiresAt: this.state.expiresAt,
    };
  }

  private async handleCaptcha(request: Request): Promise<Response> {
    if (this.state.status !== "captcha_required" || !this.state.captcha || !this.ticket) {
      return this.handleStatus();
    }
    if (this.captchaBusy) return json({ error: "The CAPTCHA answer is already being checked." }, 409);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid request body." }, 400);
    }
    const record = (body ?? {}) as Record<string, unknown>;
    const captchaKey = typeof record.captcha_key === "string" ? record.captcha_key.trim() : "";
    if (!captchaKey || captchaKey.length > 12_000) {
      return json({ error: "Missing CAPTCHA answer." }, 400);
    }

    this.captchaBusy = true;
    try {
      await this.exchangeTicket(this.ticket, captchaKey);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.fail(`Discord login error: ${detail}`);
    } finally {
      this.captchaBusy = false;
    }
    // A successful exchange delivers the token exactly once, like any other /status read.
    return this.handleStatus();
  }

  private handleClose(code: number, reason: string): void {
    this.ws = null;
    if (this.isTerminal() || this.exchanging) return;
    this.clearTimers();
    this.keys = null;
    this.state = {
      status: code === 4003 ? "expired" : "error",
      error:
        code === 4003
          ? "QR code expired. Generate a new one."
          : `Discord closed the login connection (code ${code}${reason ? `: ${reason}` : ""}).`,
      user: this.state.user,
      expiresAt: this.state.expiresAt,
    };
    this.notifyReady();
  }

  private handleStatus(): Response {
    if (this.state.status === "ready") {
      if (this.delivered || !this.state.token) {
        this.state = {
          status: "expired",
          error: "Login result was already delivered. Start a new login.",
          user: this.state.user,
          expiresAt: this.state.expiresAt,
        };
        return json(this.snapshot());
      }
      const token = this.state.token;
      this.delivered = true;
      this.state.token = undefined;
      this.keys = null;
      return json({
        status: "ready",
        user: this.state.user,
        token,
        expires_at: this.state.expiresAt,
      });
    }
    return json(this.snapshot());
  }

  private handleCancel(): Response {
    if (!this.isTerminal() || (this.state.status === "ready" && !this.delivered)) {
      this.state = {
        status: "cancelled",
        error: "Login was cancelled in the browser.",
        user: this.state.user,
        expiresAt: this.state.expiresAt,
      };
    }
    this.state.token = undefined;
    this.cleanup();
    this.notifyReady();
    return json(this.snapshot());
  }
}

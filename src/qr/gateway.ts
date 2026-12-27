export type QrStatus =
  | "starting"
  | "pending"
  | "scanned"
  | "captcha_required"
  | "ready"
  | "expired"
  | "cancelled"
  | "error";

export interface GatewayMessage {
  op: string;
  [key: string]: unknown;
}

export const REMOTE_AUTH_GATEWAY_URL = "https://remote-auth-gateway.discord.gg/?v=2";
export const REMOTE_AUTH_LOGIN_URL = "https://discord.com/api/v9/users/@me/remote-auth/login";
export const REMOTE_AUTH_ORIGIN = "https://discord.com";

export function parseGatewayMessage(raw: unknown): GatewayMessage | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      if (typeof record.op === "string") return record as GatewayMessage;
    }
  } catch {
    return null;
  }
  return null;
}

export function buildInitPayload(encodedPublicKey: string): string {
  return JSON.stringify({ op: "init", encoded_public_key: encodedPublicKey });
}

export function buildHeartbeatPayload(): string {
  return JSON.stringify({ op: "heartbeat" });
}

export function buildNonceProofPayload(proof: string): string {
  return JSON.stringify({ op: "nonce_proof", proof });
}

/** The string encoded in the QR code shown to the user. */
export function buildQrUrl(fingerprint: string): string {
  return `https://discord.com/ra/${fingerprint}`;
}

export function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export interface CaptchaChallenge {
  service: string;
  sitekey: string | null;
  rqdata: string | null;
  rqtoken: string | null;
  sessionId: string | null;
  invisible: boolean;
}

/** Reads the ticket exchange answer, including a CAPTCHA challenge when Discord asks for one. */
export function parseExchangeResponse(bodyText: string): {
  encryptedToken: string | null;
  captcha: CaptchaChallenge | null;
  detail: string | null;
} {
  let body: Record<string, unknown> = {};
  try {
    body = (JSON.parse(bodyText) as Record<string, unknown> | null) ?? {};
  } catch {
    // Not JSON: the HTTP status is all we can report.
  }
  return {
    encryptedToken: asNonEmptyString(body.encrypted_token),
    captcha:
      body.captcha_key !== undefined
        ? {
            service: asNonEmptyString(body.captcha_service) ?? "hcaptcha",
            sitekey: asNonEmptyString(body.captcha_sitekey),
            rqdata: asNonEmptyString(body.captcha_rqdata),
            rqtoken: asNonEmptyString(body.captcha_rqtoken),
            sessionId: asNonEmptyString(body.captcha_session_id),
            invisible: body.should_serve_invisible === true,
          }
        : null,
    detail: asNonEmptyString(body.message)?.slice(0, 200) ?? null,
  };
}

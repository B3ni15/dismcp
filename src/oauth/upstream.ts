import type { Env } from "../env";

export interface UpstreamTokens {
  access: string;
  refresh: string;
  /** Seconds. */
  expiresIn: number;
}

/** `rejected` means the grant is dead and the user must sign in again; otherwise it may work later. */
export type UpstreamResult = { ok: true; tokens: UpstreamTokens } | { ok: false; rejected: boolean };

/** Whose account it is, shown before the user allows access. */
export interface UpstreamAccount {
  name: string;
  detail: string;
  avatar: string | null;
}

export interface QrCheck {
  status: "pending" | "scanned" | "confirmed" | "expired" | "verify";
  /** The ticket we put in the code, echoed by the platform once it is scanned. */
  ticket: string;
  code?: string;
  redirectUri?: string;
  /** Human-readable reason when the platform refused the sign-in. */
  error?: string;
  /** Updated platform QR session state for the next call (sealed again by the OAuth server). */
  nextToken?: string;
  /** Human-readable instruction for the verification step. */
  message?: string;
}

/** Sign-in by scanning a code with the platform's phone app. */
export interface UpstreamQr {
  /** Null when the operator has not configured the app or the platform refused. */
  start(env: Partial<Env>, ticket: string, fetchImpl: typeof fetch): Promise<{ content: string; token: string } | null>;
  /** Null when the platform could not be reached; asking again is fine. */
  check(env: Partial<Env>, token: string, fetchImpl: typeof fetch, code?: string): Promise<QrCheck | null>;
  account(accessToken: string, fetchImpl: typeof fetch): Promise<UpstreamAccount>;
}

/** Sign-in on the platform's own page, through the app the operator registered there. */
export interface Upstream {
  /** Null when the operator has not configured the app. */
  authorizeUrl(env: Partial<Env>, redirectUri: string, state: string): string | null;
  exchange(env: Partial<Env>, code: string, redirectUri: string, fetchImpl: typeof fetch): Promise<UpstreamResult>;
  refresh(env: Partial<Env>, refreshToken: string, fetchImpl: typeof fetch): Promise<UpstreamResult>;
  qr?: UpstreamQr;
}

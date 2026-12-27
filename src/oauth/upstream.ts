import type { Env } from "../env";

export interface UpstreamTokens {
  access: string;
  refresh: string;
  /** Seconds. */
  expiresIn: number;
}

/** `rejected` means the grant is dead and the user must sign in again; otherwise it may work later. */
export type UpstreamResult = { ok: true; tokens: UpstreamTokens } | { ok: false; rejected: boolean };

/** Sign-in on the platform's own page, through the app the operator registered there. */
export interface Upstream {
  /** Null when the operator has not configured the app. */
  authorizeUrl(env: Partial<Env>, redirectUri: string, state: string): string | null;
  exchange(env: Partial<Env>, code: string, redirectUri: string, fetchImpl: typeof fetch): Promise<UpstreamResult>;
  refresh(env: Partial<Env>, refreshToken: string, fetchImpl: typeof fetch): Promise<UpstreamResult>;
}

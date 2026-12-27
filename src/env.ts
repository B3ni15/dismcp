import type { QrSession } from "./qr/session";

export interface Env {
  ASSETS: Fetcher;
  /** 32 random bytes, base64. Without it OAuth sign-in is disabled. */
  TOKEN_KEY?: string;
  /** Spam limits of the Discord server; without them it is not limited. */
  DISCORD_CALLS?: RateLimit;
  DISCORD_WRITES?: RateLimit;
  /** The TikTok app; without both, TikTok sign-in is off. */
  TIKTOK_CLIENT_KEY?: string;
  TIKTOK_CLIENT_SECRET?: string;
  QR_SESSION: DurableObjectNamespace<QrSession>;
}

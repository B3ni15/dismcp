import type { QrSession } from "./qr/session";

export interface Env {
  ASSETS: Fetcher;
  /** 32 random bytes, base64. Without it OAuth sign-in is disabled. */
  TOKEN_KEY?: string;
  QR_SESSION: DurableObjectNamespace<QrSession>;
}

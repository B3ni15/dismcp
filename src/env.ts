import type { QrSession } from "./qr/session";

export interface Env {
  ASSETS: Fetcher;
  QR_SESSION: DurableObjectNamespace<QrSession>;
}

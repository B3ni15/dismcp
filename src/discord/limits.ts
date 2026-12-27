import type { Env } from "../env";
import { toBase64Url } from "../oauth/seal";
import type { CallLimiter } from "./client";

/**
 * Per-account spam brake, counted by Cloudflare under a hash of the token.
 * shortcut: counts are approximate and per Cloudflare location, use a Durable Object if a strict limit is needed.
 */
export function discordLimiter(token: string, env: Partial<Env>): CallLimiter {
  let key: Promise<string> | undefined;
  return async (kind) => {
    const binding = kind === "write" ? env.DISCORD_WRITES : env.DISCORD_CALLS;
    if (!binding) return true;
    key ??= crypto.subtle
      .digest("SHA-256", new TextEncoder().encode(token))
      .then((digest) => toBase64Url(new Uint8Array(digest)));
    return (await binding.limit({ key: await key })).success;
  };
}

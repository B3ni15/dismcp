import type { Env } from "../env";
import type { Upstream, UpstreamResult } from "../oauth/upstream";

const AUTHORIZE_URL = "https://www.tiktok.com/v2/auth/authorize/";
const TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
const SCOPES = ["user.info.basic", "user.info.profile", "user.info.stats", "video.list", "video.upload"];
const TIMEOUT_MS = 15_000;

async function requestTokens(
  env: Partial<Env>,
  grant: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<UpstreamResult> {
  let body: Record<string, unknown>;
  try {
    const response = await fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: env.TIKTOK_CLIENT_KEY ?? "",
        client_secret: env.TIKTOK_CLIENT_SECRET ?? "",
        ...grant,
      }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    return { ok: false, rejected: false };
  }
  const { access_token: access, refresh_token: refresh, expires_in: expiresIn } = body;
  if (typeof access === "string" && typeof refresh === "string" && typeof expiresIn === "number") {
    return { ok: true, tokens: { access, refresh, expiresIn } };
  }
  return { ok: false, rejected: body.error === "invalid_grant" };
}

export const TIKTOK_LOGIN: Upstream = {
  authorizeUrl(env, redirectUri, state) {
    if (!env.TIKTOK_CLIENT_KEY || !env.TIKTOK_CLIENT_SECRET) return null;
    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set("client_key", env.TIKTOK_CLIENT_KEY);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", SCOPES.join(","));
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("state", state);
    // Always show TikTok's own page, so the user sees which account is being connected.
    url.searchParams.set("disable_auto_auth", "1");
    return url.href;
  },
  exchange: (env, code, redirectUri, fetchImpl) =>
    requestTokens(env, { grant_type: "authorization_code", code, redirect_uri: redirectUri }, fetchImpl),
  refresh: (env, refreshToken, fetchImpl) =>
    requestTokens(env, { grant_type: "refresh_token", refresh_token: refreshToken }, fetchImpl),
};

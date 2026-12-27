import type { Env } from "../env";
import type { QrCheck, Upstream, UpstreamResult } from "../oauth/upstream";
import { TiktokClient } from "./client";

const AUTHORIZE_URL = "https://www.tiktok.com/v2/auth/authorize/";
const OAUTH_API = "https://open.tiktokapis.com/v2/oauth";
const SCOPES = ["user.info.basic", "user.info.profile", "user.info.stats", "video.list", "video.upload"];
const TIMEOUT_MS = 15_000;

async function post(path: string, form: Record<string, string>, fetchImpl: typeof fetch): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetchImpl(`${OAUTH_API}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const app = (env: Partial<Env>) => ({
  client_key: env.TIKTOK_CLIENT_KEY ?? "",
  client_secret: env.TIKTOK_CLIENT_SECRET ?? "",
});

async function requestTokens(
  env: Partial<Env>,
  grant: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<UpstreamResult> {
  const body = await post("/token/", { ...app(env), ...grant }, fetchImpl);
  if (!body) return { ok: false, rejected: false };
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

  qr: {
    async start(env, ticket, fetchImpl) {
      if (!env.TIKTOK_CLIENT_KEY || !env.TIKTOK_CLIENT_SECRET) return null;
      const form = { client_key: env.TIKTOK_CLIENT_KEY, scope: SCOPES.join(",") };
      const body = await post("/get_qrcode/", form, fetchImpl);
      const { scan_qrcode_url: address, token } = body ?? {};
      if (typeof address !== "string" || typeof token !== "string") return null;
      // TikTok leaves a placeholder for our ticket. Without one the answer could not be verified.
      if (!/[?&]client_ticket=/.test(address)) return null;
      return { content: address.replace(/([?&]client_ticket=)[^&]*/, `$1${ticket}`), token };
    },

    async check(env, token, fetchImpl) {
      const body = await post("/check_qrcode/", { ...app(env), token }, fetchImpl);
      if (!body) return null;
      const ticket = typeof body.client_ticket === "string" ? body.client_ticket : "";
      if (body.status === "new") return { status: "pending", ticket };
      if (body.status === "scanned") return { status: "scanned", ticket };
      const confirmed: QrCheck = { status: "confirmed", ticket };
      if (typeof body.code === "string") confirmed.code = body.code;
      if (typeof body.redirect_uri === "string" && URL.canParse(body.redirect_uri)) {
        const target = new URL(body.redirect_uri);
        confirmed.code ??= target.searchParams.get("code") ?? undefined;
        confirmed.redirectUri = target.origin + target.pathname;
      }
      return body.status === "confirmed" && confirmed.code ? confirmed : { status: "expired", ticket };
    },

    async account(accessToken, fetchImpl) {
      const client = new TiktokClient(accessToken, fetchImpl);
      const basic = ["display_name", "avatar_url"];
      // The username needs a permission the user may have turned off.
      let result = await client.request("/user/info/", { fields: [...basic, "username"] });
      if (!result.ok) result = await client.request("/user/info/", { fields: basic });
      const user = (result.ok ? (result.data as { user?: Record<string, unknown> } | null)?.user : null) ?? {};
      const text = (value: unknown) => (typeof value === "string" ? value : "");
      return {
        name: text(user.display_name) || "TikTok user",
        detail: user.username ? `@${text(user.username)}` : "",
        avatar: text(user.avatar_url) || null,
      };
    },
  },
};

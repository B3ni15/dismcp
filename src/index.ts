import { env as workerEnv } from "cloudflare:workers";
import { createMcpHandler } from "agents/mcp/server";
import { SITE_URL, extractToken } from "./auth";
import type { Env } from "./env";
import { jsonResponse, readJsonBody, withSecurityHeaders } from "./http";
import {
  passwordLogin,
  twoFactorLogin,
  type PasswordLoginResult,
  type PasswordLoginState,
} from "./instagram/login";
import { createServer } from "./mcp/service";
import { authorizeMcp } from "./oauth/mcp-auth";
import { seal, servicePurpose, unseal } from "./oauth/seal";
import { handleOAuth } from "./oauth/server";
import { QrSession } from "./qr/session";
import { SERVICES, endpointsFor, serviceForHost, type Endpoint } from "./services";

export { QrSession };

const SITE_HOST = new URL(SITE_URL).hostname;
const ALLOWED_ORIGINS = [
  SITE_HOST,
  ...SERVICES.map((service) => `${service.id}.${SITE_HOST}`),
  "localhost",
  "127.0.0.1",
];

function createHandler({ path, service }: Endpoint) {
  return createMcpHandler(
    ({ requestInfo }) =>
      requestInfo
        ? createServer(
            service,
            extractToken(requestInfo, service.header),
            new URL(requestInfo.url).origin,
            workerEnv as Partial<Env>,
          )
        : createServer(service, null),
    {
      route: path,
      allowedOriginHostnames: ALLOWED_ORIGINS,
      corsOptions: {
        origin: "*",
        headers:
          "Content-Type, Accept, Authorization, X-Discord-Token, X-API-Key, X-TikTok-Token, X-Instagram-Token, mcp-session-id, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
        methods: "GET, POST, DELETE, OPTIONS",
        exposeHeaders: "mcp-session-id",
        maxAge: 86400,
      },
    },
  );
}

const MAX_TOKEN_LENGTH = 32768;

function getQrStub(env: Env, id: string | null) {
  if (!id) return null;
  try {
    return env.QR_SESSION.get(env.QR_SESSION.idFromString(id));
  } catch {
    return null;
  }
}

async function handleQrStart(env: Env): Promise<Response> {
  const id = env.QR_SESSION.newUniqueId();
  const stub = env.QR_SESSION.get(id);
  const response = await stub.fetch("https://qr.internal/start", { method: "POST" });
  const data = (await response.json()) as Record<string, unknown>;
  return jsonResponse({ id: id.toString(), ...data }, response.status);
}

async function handleQrStatus(request: Request, env: Env): Promise<Response> {
  const id = new URL(request.url).searchParams.get("id");
  const stub = getQrStub(env, id);
  if (!stub) return jsonResponse({ error: "Invalid or missing session id." }, 400);
  const response = await stub.fetch("https://qr.internal/status", { method: "GET" });
  const data = await response.text();
  return new Response(data, {
    status: response.status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function handleQrCancel(request: Request, env: Env): Promise<Response> {
  const id = new URL(request.url).searchParams.get("id");
  const stub = getQrStub(env, id);
  if (!stub) return jsonResponse({ error: "Invalid or missing session id." }, 400);
  const response = await stub.fetch("https://qr.internal/cancel", { method: "POST" });
  const data = await response.text();
  return new Response(data, {
    status: response.status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function handleQrCaptcha(request: Request, env: Env): Promise<Response> {
  const id = new URL(request.url).searchParams.get("id");
  const stub = getQrStub(env, id);
  if (!stub) return jsonResponse({ error: "Invalid or missing session id." }, 400);
  const parsed = await readJsonBody<{ captcha_key?: unknown }>(request, 16 * 1024);
  if (!parsed.ok) return parsed.response;
  const captchaKey = typeof parsed.body.captcha_key === "string" ? parsed.body.captcha_key.trim() : "";
  if (!captchaKey) return jsonResponse({ error: "Missing CAPTCHA answer." }, 400);
  if (captchaKey.length > 12_000) return jsonResponse({ error: "CAPTCHA answer is too long." }, 400);
  const response = await stub.fetch("https://qr.internal/captcha", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ captcha_key: captchaKey }),
  });
  const data = await response.text();
  return new Response(data, {
    status: response.status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

const INSTAGRAM_LOGIN_TTL_MS = 10 * 60_000;
const MAX_PASSWORD_LENGTH = 256;
const MAX_USERNAME_LENGTH = 100;

async function handleInstagramLogin(request: Request, env: Env): Promise<Response> {
  if (!env.TOKEN_KEY) {
    return jsonResponse({ error: "Sign-in is not configured: TOKEN_KEY is missing." }, 503);
  }
  const parsed = await readJsonBody<{
    username?: unknown;
    password?: unknown;
    code?: unknown;
    state?: unknown;
  }>(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  let result: PasswordLoginResult;
  if (typeof body.state === "string" && body.state) {
    if (body.state.length > MAX_TOKEN_LENGTH) return jsonResponse({ error: "Invalid sign-in state." }, 400);
    const pending = await unseal<{ s: PasswordLoginState; e: number }>(
      env.TOKEN_KEY,
      servicePurpose("login", "instagram"),
      body.state,
    );
    if (!pending?.s || !pending.e || pending.e < Date.now()) {
      return jsonResponse(
        { error: "The two-factor sign-in expired. Start over with your username and password." },
        400,
      );
    }
    result = await twoFactorLogin(pending.s, typeof body.code === "string" ? body.code.slice(0, 32) : "");
  } else {
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!username || username.length > MAX_USERNAME_LENGTH || !password || password.length > MAX_PASSWORD_LENGTH) {
      return jsonResponse(
        { error: "Enter your Instagram username and password (username up to 100, password up to 256 characters)." },
        400,
      );
    }
    result = await passwordLogin(username, password);
  }

  if (result.status === "ok") {
    return jsonResponse({ status: "ok", credential: result.credential, account: result.account }, 200);
  }
  if (result.status === "two_factor") {
    const state = await seal(env.TOKEN_KEY, servicePurpose("login", "instagram"), {
      s: result.state,
      e: Date.now() + INSTAGRAM_LOGIN_TTL_MS,
    });
    return jsonResponse(
      {
        status: "two_factor",
        state,
        message: result.message,
        totp: result.totp,
        sms: result.sms,
        masked_phone: result.maskedPhone ?? null,
      },
      200,
    );
  }
  return jsonResponse({ status: "error", error: result.error }, result.httpStatus);
}

async function handleTokenValidate(request: Request): Promise<Response> {
  const parsed = await readJsonBody<{ token?: unknown; service?: unknown }>(request);
  if (!parsed.ok) return parsed.response;

  const service = SERVICES.find((entry) => entry.id === (parsed.body.service ?? "discord"));
  if (!service?.validate) return jsonResponse({ error: "Unknown service." }, 400);

  const raw = typeof parsed.body.token === "string" ? parsed.body.token.trim() : "";
  if (!raw) return jsonResponse({ error: "Missing token." }, 400);
  if (raw.length > MAX_TOKEN_LENGTH) return jsonResponse({ error: "Token is too long." }, 400);

  const result = await service.validate(raw);
  if (!result.ok) return jsonResponse({ error: result.error }, result.status);
  return jsonResponse(result.data, 200);
}

/** Where an address is served from another file, that file. */
function assetUrl(url: URL): URL | null {
  const { pathname: path } = url;
  const own = serviceForHost(url.hostname);
  if (SERVICES.some((service) => path === `/${service.id}/authorize`)) return new URL("/authorize", url);
  if (path === "/favicon.ico") return new URL(`/icons/${own?.id ?? "mcp"}.png`, url);
  if (own && path === "/favicon.svg") return new URL(`/icons/${own.id}.svg`, url);
  if (own && path === "/") return new URL(`/start/${own.id}`, url);
  return null;
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/health") {
    if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405);
    return jsonResponse({ ok: true, service: "dismcp", storage: "none" });
  }

  const oauthResponse = await handleOAuth(request, env.TOKEN_KEY, undefined, env);
  if (oauthResponse) return oauthResponse;

  const mcp = endpointsFor(url.hostname).find((endpoint) => endpoint.path === path);
  if (mcp) {
    let mcpRequest = request;
    if (request.method !== "OPTIONS") {
      const auth = await authorizeMcp(request, env.TOKEN_KEY, mcp.service);
      if ("response" in auth) return auth.response;
      const headers = new Headers(request.headers);
      headers.set(mcp.service.header, auth.token);
      mcpRequest = new Request(request, { headers });
    }
    const response = await createHandler(mcp)(mcpRequest, env, ctx);
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  if (path === "/api/token/validate") {
    if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
    return handleTokenValidate(request);
  }

  if (path === "/api/instagram/login") {
    if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
    return handleInstagramLogin(request, env);
  }

  if (path === "/api/qr/start") {
    if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
    return handleQrStart(env);
  }

  if (path === "/api/qr/status") {
    if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405);
    return handleQrStatus(request, env);
  }

  if (path === "/api/qr/cancel") {
    if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
    return handleQrCancel(request, env);
  }

  if (path === "/api/qr/captcha") {
    if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
    return handleQrCaptcha(request, env);
  }

  if (path.startsWith("/api/")) {
    return jsonResponse({ error: "Not found." }, 404);
  }

  // The docs used to live here; browsers keep the #section across the redirect.
  if (path === "/docs" || path === "/docs/") return Response.redirect(`${url.origin}/`, 301);

  const assetResponse = await env.ASSETS.fetch(assetUrl(url) ?? request);
  const contentType = assetResponse.headers.get("content-type") ?? "";
  return withSecurityHeaders(assetResponse, contentType.includes("text/html"));
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return await route(request, env, ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return jsonResponse({ error: `Internal error: ${message}` }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

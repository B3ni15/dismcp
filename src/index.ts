import { createMcpHandler } from "agents/mcp/server";
import { extractToken } from "./auth";
import type { Env } from "./env";
import { jsonResponse, readJsonBody, validateDiscordToken, withSecurityHeaders } from "./http";
import { createDiscordMcpServer } from "./mcp/server";
import { authorizeMcp } from "./oauth/mcp-auth";
import { handleOAuth } from "./oauth/server";
import { QrSession } from "./qr/session";

export { QrSession };

const mcpHandler = createMcpHandler(
  (context) => {
    const token = context.requestInfo ? extractToken(context.requestInfo) : null;
    return createDiscordMcpServer(token);
  },
  {
    route: "/mcp",
    allowedOriginHostnames: ["dismcp.devbeni.lol", "localhost", "127.0.0.1"],
    corsOptions: {
      origin: "*",
      headers:
        "Content-Type, Accept, Authorization, X-Discord-Token, mcp-session-id, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
      methods: "GET, POST, DELETE, OPTIONS",
      exposeHeaders: "mcp-session-id",
      maxAge: 86400,
    },
  },
);

const MAX_TOKEN_LENGTH = 512;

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

async function handleTokenValidate(request: Request): Promise<Response> {
  const parsed = await readJsonBody<{ token?: unknown }>(request);
  if (!parsed.ok) return parsed.response;

  const raw = typeof parsed.body.token === "string" ? parsed.body.token.trim() : "";
  if (!raw) return jsonResponse({ error: "Missing token." }, 400);
  if (raw.length > MAX_TOKEN_LENGTH) return jsonResponse({ error: "Token is too long." }, 400);

  const result = await validateDiscordToken(raw);
  if (!result.ok) return jsonResponse({ error: result.error }, result.status);
  return jsonResponse(result.data, 200);
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/health") {
    if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405);
    return jsonResponse({ ok: true, service: "dismcp", storage: "none" });
  }

  const oauthResponse = await handleOAuth(request, env.TOKEN_KEY);
  if (oauthResponse) return oauthResponse;

  if (path === "/mcp") {
    let mcpRequest = request;
    if (request.method !== "OPTIONS") {
      const auth = await authorizeMcp(request, env.TOKEN_KEY);
      if ("response" in auth) return auth.response;
      const headers = new Headers(request.headers);
      headers.set("X-Discord-Token", auth.token);
      mcpRequest = new Request(request, { headers });
    }
    const response = await mcpHandler(mcpRequest, env, ctx);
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

  if (path.startsWith("/api/")) {
    return jsonResponse({ error: "Not found." }, 404);
  }

  const assetResponse = await env.ASSETS.fetch(request);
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

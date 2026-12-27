import { redactToken } from "./auth";
import { DiscordClient } from "./discord/client";

export const HTML_CSP = [
  "default-src 'self'",
  // hCaptcha is loaded only when Discord asks for a CAPTCHA during QR sign-in.
  "script-src 'self' https://hcaptcha.com https://*.hcaptcha.com",
  "style-src 'self' 'unsafe-inline' https://hcaptcha.com https://*.hcaptcha.com",
  // Discord's CDN serves the avatar in the sign-in preview.
  "img-src 'self' data: https://cdn.discordapp.com https://hcaptcha.com https://*.hcaptcha.com",
  "connect-src 'self' https://hcaptcha.com https://*.hcaptcha.com",
  "font-src 'self' https://hcaptcha.com https://*.hcaptcha.com",
  "frame-src https://hcaptcha.com https://*.hcaptcha.com",
  "media-src https://hcaptcha.com https://*.hcaptcha.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function withSecurityHeaders(response: Response, isHtml: boolean): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  if (isHtml) {
    headers.set("X-Frame-Options", "DENY");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("Content-Security-Policy", HTML_CSP);
    headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export type BodyResult<T> = { ok: true; body: T } | { ok: false; response: Response };

export async function readJsonBody<T = Record<string, unknown>>(
  request: Request,
  maxBytes = 64 * 1024,
): Promise<BodyResult<T>> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, response: jsonResponse({ error: "Request body too large." }, 413) };
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, response: jsonResponse({ error: "Could not read request body." }, 400) };
  }
  if (new TextEncoder().encode(text).length > maxBytes) {
    return { ok: false, response: jsonResponse({ error: "Request body too large." }, 413) };
  }
  if (text.trim().length === 0) {
    return { ok: false, response: jsonResponse({ error: "Request body is required." }, 400) };
  }
  try {
    return { ok: true, body: JSON.parse(text) as T };
  } catch {
    return { ok: false, response: jsonResponse({ error: "Invalid JSON body." }, 400) };
  }
}

export type TokenValidation =
  | { ok: true; data: unknown }
  | { ok: false; status: number; error: string };

export async function validateDiscordToken(
  token: string,
  fetchImpl?: typeof fetch,
): Promise<TokenValidation> {
  const client = new DiscordClient(token, fetchImpl ? { fetchImpl } : {});
  const result = await client.request("GET", "/users/@me");
  if (result.ok) return { ok: true, data: result.data };
  const text = result.result.content[0].text;
  if (text.startsWith("Discord rejected the request (HTTP 401)") || text.startsWith("Discord rejected the request (HTTP 403)")) {
    return {
      ok: false,
      status: 401,
      error: "Discord rejected that token. Make sure it is a valid, current Discord user token and try again.",
    };
  }
  return {
    ok: false,
    status: 401,
    error: redactToken(text, token),
  };
}

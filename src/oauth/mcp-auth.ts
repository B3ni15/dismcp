import { extractToken } from "../auth";
import { jsonResponse } from "../http";
import type { Service } from "../mcp/service";
import { DISCORD } from "../services";
import { servicePurpose, unseal } from "./seal";
import { ACCESS_TOKEN_PREFIX } from "./server";

function unauthorized(request: Request, service: Service, invalid: boolean): Response {
  const { origin, pathname } = new URL(request.url);
  const metadata = `${origin}/.well-known/oauth-protected-resource${pathname}`;
  const response = jsonResponse(
    {
      error: invalid ? "invalid_token" : "unauthorized",
      error_description: service.upstream
        ? "Sign in through your MCP client."
        : `Sign in through your MCP client, or send a ${service.credential}.`,
    },
    401,
  );
  response.headers.set(
    "WWW-Authenticate",
    `Bearer ${invalid ? 'error="invalid_token", ' : ""}resource_metadata="${metadata}"`,
  );
  response.headers.set("Access-Control-Allow-Origin", "*");
  response.headers.set("Access-Control-Expose-Headers", "WWW-Authenticate");
  return response;
}

/** Resolves the service credential of an MCP request, or the 401 that starts OAuth. */
export async function authorizeMcp(
  request: Request,
  key: string | undefined,
  service: Service = DISCORD,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<{ token: string } | { response: Response }> {
  const token = extractToken(request, service.header);
  if (!token) return { response: unauthorized(request, service, false) };
  if (!token.startsWith(ACCESS_TOKEN_PREFIX)) {
    return service.upstream ? { response: unauthorized(request, service, true) } : { token };
  }

  const access = key
    ? await unseal<{ t: string; e?: number }>(key, servicePurpose("access", service.id), token.slice(ACCESS_TOKEN_PREFIX.length))
    : null;
  if (!access || (access.e !== undefined && access.e <= Date.now())) {
    return { response: unauthorized(request, service, true) };
  }
  if (service.checkSession) {
    let status: Awaited<ReturnType<NonNullable<Service["checkSession"]>>> = "unavailable";
    try {
      status = await service.checkSession(access.t, fetchImpl);
    } catch {
      status = "unavailable";
    }
    if (status === "invalid") return { response: unauthorized(request, service, true) };
  }
  return { token: access.t };
}

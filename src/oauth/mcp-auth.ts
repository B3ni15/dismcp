import { extractToken } from "../auth";
import { jsonResponse } from "../http";
import { unseal } from "./seal";
import { ACCESS_TOKEN_PREFIX } from "./server";

function unauthorized(request: Request, invalid: boolean): Response {
  const metadata = `${new URL(request.url).origin}/.well-known/oauth-protected-resource/mcp`;
  const response = jsonResponse(
    {
      error: invalid ? "invalid_token" : "unauthorized",
      error_description: "Sign in to dismcp through your MCP client, or send a Discord token.",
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

/** Resolves the Discord token of an MCP request, or the 401 that starts OAuth. */
export async function authorizeMcp(
  request: Request,
  key: string | undefined,
): Promise<{ token: string } | { response: Response }> {
  const token = extractToken(request);
  if (!token) return { response: unauthorized(request, false) };
  if (!token.startsWith(ACCESS_TOKEN_PREFIX)) return { token };

  const access = key
    ? await unseal<{ t: string }>(key, "access", token.slice(ACCESS_TOKEN_PREFIX.length))
    : null;
  return access ? { token: access.t } : { response: unauthorized(request, true) };
}

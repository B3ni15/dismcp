export const SITE_URL = "https://mcp.devbeni.lol";
export const LOGIN_URL = `${SITE_URL}/#discord`;

export interface ToolErrorResult {
  isError: true;
  content: Array<{ type: "text"; text: string }>;
}

export function toolError(text: string): ToolErrorResult {
  return { isError: true, content: [{ type: "text", text }] };
}

function cleanToken(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value.trim().replace(/^["']|["']$/g, "").trim();
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Extracts the credential from an MCP request.
 * Precedence: the service's own header > Authorization (Bearer or raw) > ?token= query.
 */
export function extractToken(request: Request, header = "X-Discord-Token"): string | null {
  const custom = cleanToken(request.headers.get(header));
  if (custom) return custom;

  const authorization = cleanToken(request.headers.get("authorization"));
  if (authorization) {
    const bearer = /^Bearer\s+(.+)$/i.exec(authorization);
    const token = cleanToken(bearer ? bearer[1] : authorization);
    if (token) return token;
  }

  const url = new URL(request.url);
  return cleanToken(url.searchParams.get("token"));
}

/** Removes any occurrence of the token (raw or URL-encoded) from diagnostic text. */
export function redactToken(text: string, token: string | null | undefined): string {
  if (!token) return text;
  let output = text.split(token).join("***");
  const encoded = encodeURIComponent(token);
  if (encoded !== token) {
    output = output.split(encoded).join("***");
  }
  return output;
}

export function authErrorResult(
  status: number,
  rawBody: string,
  token?: string | null,
): ToolErrorResult {
  const body = redactToken(rawBody || "(empty response)", token);
  return toolError(
    [
      `Discord rejected the request (HTTP ${status}). The Discord token is missing, expired, or was revoked, so you are signed out.`,
      "",
      `Re-authenticate Discord in your MCP client (Claude Code: /mcp) to sign in again. Setup instructions: ${LOGIN_URL}`,
      "dismcp stores no account data; the token is only sent with your requests.",
      "",
      `Discord response: ${body}`,
    ].join("\n"),
  );
}

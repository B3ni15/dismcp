export const LOGIN_URL = "https://dismcp.devbeni.lol/#login";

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
 * Extracts the Discord user token from an MCP request.
 * Precedence: X-Discord-Token header > Authorization (Bearer or raw) > ?token= query.
 */
export function extractToken(request: Request): string | null {
  const custom = cleanToken(request.headers.get("x-discord-token"));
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

export function loginRequiredMessage(reason = "No Discord token was provided."): string {
  return [
    reason,
    "",
    "This MCP server stores nothing. Your Discord user token must be supplied with each request:",
    "  • header  X-Discord-Token: <token>",
    "  • header  Authorization: Bearer <token>",
    "  • or URL  https://dismcp.devbeni.lol/mcp?token=<token>",
    "",
    `Ask the user to open ${LOGIN_URL} and sign in (QR code with the Discord mobile app, or paste a token).`,
    "The page generates a ready-to-paste MCP client configuration. Then update the MCP client configuration and retry.",
  ].join("\n");
}

export function authErrorResult(
  status: number,
  rawBody: string,
  token?: string | null,
): ToolErrorResult {
  const body = redactToken(rawBody || "(empty response)", token);
  return toolError(
    [
      `Discord rejected the request (HTTP ${status}). The Discord token may be missing, expired, or invalid.`,
      "",
      `Open ${LOGIN_URL} to sign in again (QR code or token) and copy the generated MCP configuration.`,
      "dismcp stores no account data; the token is only sent with your requests.",
      "",
      `Discord response: ${body}`,
    ].join("\n"),
  );
}

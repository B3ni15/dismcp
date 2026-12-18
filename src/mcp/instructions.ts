export const SERVER_NAME = "dismcp";
export const SERVER_VERSION = "1.0.0";

export const SERVER_INSTRUCTIONS = `dismcp is a stateless proxy to the Discord REST API (v10) that acts as the authenticated Discord user whose token is supplied with the request.

HOW TO USE
- Every tool returns the raw JSON returned by Discord (pretty-printed), unmodified. A successful 204 No Content is shown as {"ok":true,"status":204}.
- Discord IDs are snowflakes. Always pass them as strings, never as numbers.
- Read tools accept pagination parameters: limit, before, after, around (or offset for search). Pass the last/first ID from a previous page to paginate.
- Write and moderation tools act as the authenticated user. Confirm destructive actions with the user before calling them.
- Prefer the specific tools. For any endpoint not covered, use discord_api_request with a path relative to https://discord.com/api/v10 (for example "/users/@me/guilds").

AUTHENTICATION
- This server stores nothing. The user's Discord token is sent by the MCP client with every request (X-Discord-Token header, Authorization: Bearer header, or ?token= query parameter).
- If a tool says the account is not connected, or Discord returns 401/403, tell the user to open https://dismcp.devbeni.lol/#login, sign in with the QR code (Discord mobile app) or paste a token, then update their MCP client configuration with the generated config and retry.

RATE LIMITS AND ERRORS
- On HTTP 429 the server retries short waits automatically; longer waits are returned with retry_after (seconds). Wait and retry later.
- Discord error bodies are returned verbatim so you can inspect code and message fields.

DISCLAIMER
- dismcp is open source and not affiliated with Discord. Automating a user account may violate Discord's Terms of Service; the user accepts that risk by using this server.`;

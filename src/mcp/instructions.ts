export const SERVER_VERSION = "2.0.0";

export const SERVER_INSTRUCTIONS = `dismcp is a stateless proxy to the Discord REST API (v10) that acts as the authenticated Discord user whose token is supplied with the request.

HOW TO USE
- Every tool returns the raw JSON returned by Discord (pretty-printed), unmodified. A successful 204 No Content is shown as {"ok":true,"status":204}.
- Discord IDs are snowflakes. Always pass them as strings, never as numbers.
- Read tools accept pagination parameters: limit, before, after, around (or offset for search). Pass the last/first ID from a previous page to paginate.
- Write and moderation tools act as the authenticated user. Confirm destructive actions with the user before calling them.
- Prefer the specific tools. For any endpoint not covered, use discord_api_request with a path relative to https://discord.com/api/v10 (for example "/users/@me/guilds").

AUTHENTICATION
- This server keeps no account database. The MCP client signs in through OAuth and sends an encrypted access token with every request. A raw Discord token (X-Discord-Token header, Authorization: Bearer header, or ?token= query parameter) also works.
- If a tool says the account is not connected, or Discord returns 401/403, tell the user to re-authenticate the Discord server in their MCP client (Claude Code: /mcp) and retry. Setup instructions: https://mcp.devbeni.lol/#discord

RATE LIMITS AND ERRORS
- On HTTP 429 the server retries short waits automatically; longer waits are returned with retry_after (seconds). Wait and retry later.
- To prevent spam this server allows about 60 calls a minute per account, of which 10 may be changes (anything but GET). A refused call was not sent. Never retry in a loop, and never split work to get around the limit.
- Discord error bodies are returned verbatim so you can inspect code and message fields.

DISCLAIMER
- dismcp is open source and not affiliated with Discord. Automating a user account may violate Discord's Terms of Service; the user accepts that risk by using this server.`;

# dismcp

**Your Discord, in your agent's hands.** An open-source, zero-storage remote MCP server for Discord, running on Cloudflare Workers.

- **Live service:** https://dismcp.devbeni.lol
- **Add to your client:** https://dismcp.devbeni.lol/#connect
- **Documentation:** https://dismcp.devbeni.lol/docs/
- **Terms of Service:** https://dismcp.devbeni.lol/terms/
- **Privacy Policy:** https://dismcp.devbeni.lol/privacy/
- **MCP endpoint:** `https://dismcp.devbeni.lol/mcp` (Streamable HTTP)

dismcp lets any AI agent use your own Discord account through the official Discord REST API. Add one URL to your MCP client; it opens our sign-in page (OAuth), where you scan a QR code with the Discord mobile app (or paste a token as a fallback) and press **Allow**.

> **Disclaimer:** dismcp is an independent project, not affiliated with or endorsed by Discord Inc. Automating a Discord user account (a "self-bot") can violate Discord's Terms of Service and may result in warnings, restrictions or permanent account termination. Use at your own risk; consider a throwaway account for experiments. See the [Terms of Service](https://dismcp.devbeni.lol/terms/).

## Highlights

| | |
|---|---|
| **53 Discord tools** | Account, relationships, guilds, channels, threads, messages, reactions, members, roles, moderation, invites and a raw API escape hatch. |
| **Raw Discord JSON** | Every tool proxies to `https://discord.com/api/v10` and returns Discord's JSON unmodified, with server instructions that teach the agent how to use it. |
| **Zero storage** | No D1, KV, R2, Queues, cookies, analytics or application logs. No Durable Object storage writes. The token is never persisted server-side. |
| **OAuth sign-in** | Standard MCP authorization (OAuth 2.1 + PKCE), stateless. QR login via Discord's remote-auth gateway plus a token-paste fallback. |
| **Free on Cloudflare Workers** | Stateless Worker + one ephemeral Durable Object class for QR login. Runs on the Workers free plan. |
| **Open source, MIT** | Read, audit, self-host and extend every line. |

## Architecture

```
MCP client ──(HTTPS + Discord token per request)──▶ dismcp Worker ──▶ https://discord.com/api/v10
      ▲                                                    │
      │                                                    ├─ /mcp           MCP (Streamable HTTP)
      │                                                    ├─ /api/qr/*      ephemeral QR login
      │                                                    ├─ /api/token/*   token validation
      │                                                    └─ /*             static landing, docs, legal pages
      │
Browser login page ◀── token delivered once ── QrSession Durable Object (WebSocket + RSA keys + token, memory only)
```

| Component | Location | Role |
|---|---|---|
| Worker entry & router | `src/index.ts` | Routes `/mcp`, `/api/*`, `/health`; serves static assets with security headers |
| MCP server | `src/mcp/server.ts`, `src/mcp/tools/*` | Registers all 53 tools; extracts the token per request; returns raw JSON text |
| Server instructions | `src/mcp/instructions.ts` | Usage guidance sent to agents during `initialize` |
| Discord REST client | `src/discord/client.ts` | Raw proxy to Discord API v10, token redaction, 429 retry handling |
| OAuth | `src/oauth/*` | Stateless authorization server: sealed client IDs, codes and access tokens |
| Auth helpers | `src/auth.ts` | Token extraction precedence, redaction, login guidance |
| QR login | `src/qr/session.ts`, `src/qr/gateway.ts`, `src/qr/crypto.ts` | Ephemeral Durable Object: remote-auth WebSocket, RSA-OAEP, QR SVG, one-time token delivery |
| HTTP helpers | `src/http.ts`, `src/env.ts` | JSON responses, CSP/security headers, token validation |
| Static pages | `public/` | Landing + login app (`index.html`, `styles.css`, `app.js`), sign-in page (`authorize.html`, `authorize.js`), docs (`docs/`), terms (`terms/`), privacy (`privacy/`) |
| Tests | `tests/` | Vitest unit tests for auth, Discord client, QR crypto/gateway, Worker helpers and all 53 tools |

### Zero-storage invariants

- No database, KV, R2, Queues, Analytics Engine or Durable Object storage writes anywhere in the codebase.
- **MCP requests:** the token from `X-Discord-Token`, `Authorization` or `?token=` is used for that request's Discord call and then discarded. Tokens are redacted from any error text returned to the agent.
- **QR login:** `QrSession` holds its WebSocket, one-time RSA-OAEP key pair, scanned user payload and decrypted token only in instance memory. The token is returned to the polling browser **once**, then cleared; the WebSocket is closed and keys are dropped. Sessions end on approval, cancellation or timeout (capped at 5 minutes).
- **OAuth:** client IDs, codes (60 s) and access tokens are encrypted values, not database rows.
- **Browser:** the sign-in page keeps the token in page memory only — never `localStorage`, `sessionStorage` or cookies — and sends it once, when you press Allow.
- **No logging/analytics:** the Worker emits no request logs, and Workers Logs (`observability`) is disabled in `wrangler.jsonc`.
- `QR_SESSION` is the only stateful binding, and it exists solely as short-lived in-memory state for the QR handshake.

## Quick start

```bash
claude mcp add --transport http dismcp https://dismcp.devbeni.lol/mcp
```

Then run `/mcp` in Claude Code and choose **Authenticate**. Other OAuth-capable MCP clients need only the URL `https://dismcp.devbeni.lol/mcp`. Your browser opens the sign-in page: check where access will be sent, scan the QR code with the Discord app, press **Allow**.

## Manual token configuration (advanced)

For clients without OAuth support. The endpoint is `https://dismcp.devbeni.lol/mcp`. Replace `<YOUR_DISCORD_TOKEN>` with your token. Sending the token in a header is recommended; `?token=<url-encoded-token>` is supported for clients that cannot set headers.

**Claude Code**

```bash
claude mcp add --transport http dismcp https://dismcp.devbeni.lol/mcp --header "X-Discord-Token: <YOUR_DISCORD_TOKEN>"
```

**Cursor** (`.cursor/mcp.json` or `~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "dismcp": {
      "url": "https://dismcp.devbeni.lol/mcp",
      "headers": { "X-Discord-Token": "<YOUR_DISCORD_TOKEN>" }
    }
  }
}
```

**VS Code** (`.vscode/mcp.json`)

```json
{
  "servers": {
    "dismcp": {
      "type": "http",
      "url": "https://dismcp.devbeni.lol/mcp",
      "headers": { "X-Discord-Token": "<YOUR_DISCORD_TOKEN>" }
    }
  }
}
```

**opencode** (`opencode.json`)

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "dismcp": {
      "type": "remote",
      "url": "https://dismcp.devbeni.lol/mcp",
      "headers": { "X-Discord-Token": "<YOUR_DISCORD_TOKEN>" },
      "enabled": true
    }
  }
}
```

**stdio-only clients via `mcp-remote`**

```json
{
  "mcpServers": {
    "dismcp": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://dismcp.devbeni.lol/mcp",
        "--header",
        "X-Discord-Token: <YOUR_DISCORD_TOKEN>"
      ]
    }
  }
}
```

**URL query fallback**

```
https://dismcp.devbeni.lol/mcp?token=<URL_ENCODED_DISCORD_TOKEN>
```

Keep generated configs private: anyone with your token has full access to your Discord account. More examples and details are on the [docs page](https://dismcp.devbeni.lol/docs/).

## Authentication

Token extraction precedence on every `/mcp` request:

1. `X-Discord-Token: <token>` header
2. `Authorization: Bearer <token>` or `Authorization: <token>` header
3. `?token=<token>` query parameter

If no token is supplied, `/mcp` answers `401` with a `WWW-Authenticate` header pointing to `/.well-known/oauth-protected-resource/mcp`, which starts the OAuth flow. Access tokens issued by it start with `dmcp_` and hold your Discord token encrypted with the server's `TOKEN_KEY`; only the server can open them.

There is no per-client revocation: change your Discord password (your access) or rotate `TOKEN_KEY` (everyone's).

## HTTP API

Base URL: `https://dismcp.devbeni.lol`

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | `{"ok":true,"service":"dismcp","storage":"none"}` |
| `POST` | `/api/qr/start` | Starts a QR login session; returns `{ id, status, qr_url, qr_svg, expires_at }` |
| `GET` | `/api/qr/status?id=<session_id>` | Polls the session; when `ready`, returns `{ status, user, token, expires_at }` exactly once |
| `POST` | `/api/qr/cancel?id=<session_id>` | Cancels the session, closes the WebSocket and clears memory |
| `POST` | `/api/token/validate` | Body `{ "token": "..." }`; validates via `GET /users/@me` and returns the raw user JSON |
| `GET` | `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server` | OAuth metadata |
| `POST` | `/register`, `/token` | Client registration and code exchange |
| `GET` | `/authorize` | Sign-in page |
| `GET`, `POST` | `/api/oauth/client`, `/api/oauth/approve` | Used by the sign-in page |
| `POST` | `/mcp` | MCP Streamable HTTP endpoint (JSON-RPC 2.0) |

Errors are JSON `{"error":"..."}` with an appropriate status. MCP and API responses use `Cache-Control: no-store`. Request bodies are limited to 64 KiB.

Example MCP call:

```bash
curl -s https://dismcp.devbeni.lol/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "X-Discord-Token: <YOUR_DISCORD_TOKEN>" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"discord_get_me","arguments":{}}}'
```

Full request/response reference: [docs → HTTP API](https://dismcp.devbeni.lol/docs/#api).

## Tools (53)

All tools return Discord's raw JSON (pretty-printed), accept snowflake IDs as strings, and proxy to Discord API v10. A `204 No Content` response is represented as `{"ok":true,"status":204}`.

- **Account & relationships (9):** `discord_get_me`, `discord_get_user`, `discord_list_guilds`, `discord_list_dms`, `discord_create_dm`, `discord_list_relationships`, `discord_send_friend_request`, `discord_remove_relationship`, `discord_get_invite`
- **Guilds (13):** `discord_get_guild`, `discord_modify_guild`, `discord_list_guild_channels`, `discord_list_guild_members`, `discord_search_guild_members`, `discord_get_guild_member`, `discord_list_guild_roles`, `discord_list_guild_emojis`, `discord_list_guild_invites`, `discord_list_guild_bans`, `discord_get_guild_ban`, `discord_get_guild_audit_log`, `discord_list_active_threads`
- **Channels & threads (11):** `discord_get_channel`, `discord_create_guild_channel`, `discord_modify_channel`, `discord_delete_channel`, `discord_create_invite`, `discord_list_pins`, `discord_pin_message`, `discord_unpin_message`, `discord_start_thread`, `discord_join_thread`, `discord_leave_thread`
- **Messages (10):** `discord_get_messages`, `discord_get_message`, `discord_search_messages`, `discord_send_message`, `discord_edit_message`, `discord_delete_message`, `discord_add_reaction`, `discord_remove_own_reaction`, `discord_list_reactions`, `discord_trigger_typing`
- **Members, roles & moderation (9):** `discord_modify_guild_member`, `discord_kick_member`, `discord_ban_member`, `discord_unban_member`, `discord_add_member_role`, `discord_remove_member_role`, `discord_create_role`, `discord_modify_role`, `discord_delete_role`
- **Escape hatch (1):** `discord_api_request` — call any other `/api/v10` endpoint with `method`, `path`, optional `body` and `query`.

Detailed tool documentation: [docs → Tools](https://dismcp.devbeni.lol/docs/#tools).

## Self-hosting

Requirements: a Cloudflare account, a domain on Cloudflare (or use `workers.dev`), and Node.js 22.19+ (current Wrangler minimum; latest LTS recommended).

```bash
git clone https://github.com/B3ni15/dismcp.git
cd dismcp
npm install
npx wrangler login
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
npx wrangler secret put TOKEN_KEY   # paste the value printed above
npx wrangler deploy
```

For `npm run dev`, put `TOKEN_KEY=<value>` in `.dev.vars` (git-ignored).

`wrangler.jsonc` contains:

- the Worker name and `src/index.ts` entry point;
- static assets from `./public` bound as `ASSETS` with `run_worker_first: true`;
- the `QR_SESSION` Durable Object binding for `QrSession` and its `v1` SQLite-class migration (storage is never written);
- a custom-domain route for `dismcp.devbeni.lol` — change it to your domain or remove the route to use `workers.dev`;
- `observability.enabled: false`.

If you host on another domain, update `LOGIN_URL` in `src/auth.ts` and `allowedOriginHostnames` in `src/index.ts` so login guidance and CORS point to your deployment.

Local development:

```bash
npm run dev        # wrangler dev on http://localhost:8787
npm test           # vitest unit tests
npm run typecheck  # tsc --noEmit
```

## QR login protocol notes

- Connects to `wss://remote-auth-gateway.discord.gg/?v=2` with `Origin: https://discord.com` (outbound WebSocket `fetch` with `Upgrade: websocket` from the Durable Object).
- `hello` → generates a 2048-bit RSA-OAEP (SHA-256) key pair, exports SPKI as standard base64, sends `init`.
- `nonce_proof` → decrypts the nonce bytes and replies with `base64url(SHA-256(decrypted_nonce_bytes))` — the nonce is random binary, not text.
- `pending_remote_init` → builds the QR URL `https://discord.com/ra/<fingerprint>` and renders an SVG locally with `uqr`.
- `pending_ticket` → decrypts `id:discriminator:avatar:username` for display.
- `pending_login` → `POST https://discord.com/api/v9/users/@me/remote-auth/login` with the ticket, decrypts `encrypted_token`, stores it in memory only.
- Polling `GET /api/qr/status?id=<id>` delivers the token once; then it is cleared.
- Heartbeats follow `hello.heartbeat_interval`; the session expires using Discord's `timeout_ms` capped at 5 minutes.

## Privacy & security

- **Zero storage:** no D1, KV, R2, cookies, `localStorage`, `sessionStorage`, analytics or application logs.
- **Token handling:** tokens are read per request, used only for that Discord API call, never logged, and redacted (`***`) from error messages.
- **Headers:** strict Content-Security-Policy (no inline scripts/styles, no third-party origins), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on MCP/API responses, and `Permissions-Policy` disabling camera, microphone and geolocation.
- **CORS:** browser origins for `/mcp` are restricted to `dismcp.devbeni.lol`, `localhost` and `127.0.0.1`; non-browser MCP clients are unaffected.
- **Ephemeral QR session:** random unguessable session ID, one-time RSA key pair, single token delivery, no Durable Object storage writes.
- **Hosting reality:** Cloudflare and Discord process standard network metadata as any host and API provider does, under their own policies. See the [Privacy Policy](https://dismcp.devbeni.lol/privacy/) for the full explanation.

## Legal

- [Terms of Service](https://dismcp.devbeni.lol/terms/) — acceptable use, Discord automation risk, warranties, liability.
- [Privacy Policy](https://dismcp.devbeni.lol/privacy/) — what is processed in memory, what is never collected, third parties, your rights.

## License

[MIT](./LICENSE) © 2026 devbeni. Not affiliated with Discord Inc.

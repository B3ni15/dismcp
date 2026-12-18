# dismcp — Design Specification

- **Date:** 2026-12-18
- **Status:** Approved (with amendments: OAuth-style login, raw API data, open source, zero storage)
- **Domain:** `https://dismcp.devbeni.lol`
- **Runtime:** Cloudflare Workers (free plan compatible)

## 1. Overview

dismcp is an open-source, stateless remote MCP (Model Context Protocol) server that lets an AI
agent use a Discord **user account** via the official Discord REST API. A user signs in through an
OAuth-style web page — by scanning a QR code with the Discord mobile app (default) or by pasting a
user token (fallback) — and receives a ready-to-copy MCP client configuration.

Every MCP tool call is a raw proxy to `https://discord.com/api/v10` using the user's token supplied
with that request. Discord's JSON response is returned to the agent unmodified. The Worker stores
no user data: no database, no KV, no R2, no Durable Object storage writes, no analytics, no token
logging.

### Goals

1. One-command deployment on Cloudflare Workers at `dismcp.devbeni.lol`.
2. OAuth-style login page with QR code (default) and token-entry fallback.
3. Complete Discord user-account REST coverage: reading, messaging, guild management, moderation,
   roles, invites, DMs, relationships, plus a generic raw-request escape hatch.
4. Raw Discord JSON responses and clear agent-facing usage instructions.
5. Zero persistent storage; tokens never logged or saved server-side.
6. Open source (MIT), reproducible by anyone.

### Non-goals

- Discord bot accounts, OAuth2 application tokens, or gateway/voice/real-time event streaming.
- Persisting tokens, sessions, or request history.
- Server-side summarisation or transformation of Discord payloads.
- Circumventing Discord permissions or rate limits.

### Risk disclosure

Automating a Discord user account ("selfbot") can violate Discord's Terms of Service and may lead
to account termination. This is stated prominently on the landing page, in the README, and in the
MCP instructions. Use at your own risk.

## 2. Architecture

```
                         ┌───────────────────────────────────────────────┐
 Browser ── HTTPS ──────▶│  Cloudflare Worker  "dismcp"                  │
 (landing + login UI)    │  dismcp.devbeni.lol                           │
                         │                                               │
 MCP client ── /mcp ────▶│  fetch router                                 │
 (Streamable HTTP)       │   ├─ /            static assets (landing/UI)  │
                         │   ├─ /mcp         stateless createMcpHandler  │
                         │   ├─ /api/qr/*    ──▶ QrSession DO (ephemeral)│
                         │   ├─ /api/token/validate                      │
                         │   └─ /health                                  │
                         └───────────┬───────────────────┬───────────────┘
                                     │                   │
                     outbound WSS    │                   │ HTTPS REST
                                     ▼                   ▼
                 remote-auth-gateway.discord.gg   discord.com/api/v10
```

### Components

| Component | Path | Responsibility |
| --- | --- | --- |
| Worker entry | `src/index.ts` | Routing, security headers, static assets, MCP handler, QR/token APIs |
| MCP server factory | `src/mcp/server.ts` | Builds a fresh SDK v2 `McpServer` per request, registers tools, exposes instructions |
| Tool modules | `src/mcp/tools/*.ts` | Zod-validated tool definitions grouped by domain; return raw Discord JSON |
| Discord REST client | `src/discord/client.ts` | `fetch` wrapper for `discord.com/api/v10`, token header, error mapping, 429 retry |
| Token extraction | `src/auth.ts` | Reads token from `X-Discord-Token`, `Authorization`, or `?token=`; login-error helper |
| QR session DO | `src/qr/session.ts` | Remote-auth WebSocket client, RSA-OAEP handshake, QR fingerprint, ticket exchange |
| QR crypto helpers | `src/qr/crypto.ts` | WebCrypto RSA-OAEP 2048, base64/base64url, nonce proof, payload decryption |
| Login/landing assets | `public/index.html`, `public/styles.css`, `public/app.js`, `public/favicon.svg` | OAuth-style login + landing page, QR rendering, config generator |
| Tests | `tests/*.test.ts` | Vitest unit tests (crypto, auth, Discord client, tools) |
| Repo docs | `README.md`, `LICENSE`, `docs/` | Open-source documentation |

### No-storage invariant

- No D1, KV, R2, Queues, Analytics Engine, or `ctx.storage` usage anywhere.
- Durable Object `QrSession` holds its state (WebSocket, private key, pending user, token) only in
  instance memory; the token is returned once to the polling browser and immediately cleared; the
  WebSocket is closed afterwards. The DO is addressed by a random unique ID per login attempt and
  is never reused.
- The Discord token lives only in the user's MCP client configuration and in the memory of each
  request. It is never written to logs, responses other than the intended API response, or storage.

## 3. HTTP routes

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | Landing page + login UI (static) |
| `GET` | `/assets/*` | Static CSS/JS/SVG |
| `POST`/`GET`/`DELETE` | `/mcp` | Stateless Streamable HTTP MCP endpoint (`createMcpHandler`) |
| `POST` | `/api/qr/start` | Starts a `QrSession`; returns `{ id, qr_url, qr_svg, expires_at }` |
| `GET` | `/api/qr/status?id=...` | Polls status; when `ready`, returns token once |
| `POST` | `/api/qr/cancel?id=...` | Cancels and closes the QR session |
| `POST` | `/api/token/validate` | `{ token }` → validates against `GET /users/@me`; returns raw user JSON |
| `GET` | `/health` | `{ ok: true, storage: "none" }` |

All `/api/*` and `/mcp` responses set `Cache-Control: no-store`. Security headers on HTML:
`Content-Security-Policy` (self-only, no inline script except same-origin bundles), `X-Frame-Options:
DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`.

## 4. Authentication

### 4.1 Token extraction (MCP requests)

Precedence:

1. `X-Discord-Token: <token>` header
2. `Authorization: Bearer <token>` or `Authorization: <token>`
3. `?token=<token>` query parameter (URL-encoded)

If none is present or Discord rejects it (401), tools do not fail the MCP connection; they return
an MCP tool result with `isError: true` and text explaining how to connect, including the login
URL `https://dismcp.devbeni.lol/#login` and the config snippet reminder. Token values are never
echoed back.

### 4.2 QR login (default, OAuth-style)

Protocol: Discord Remote Authentication Gateway.

1. Browser calls `POST /api/qr/start`. Worker creates a fresh `QrSession` DO and asks it to connect.
2. DO fetches `wss://remote-auth-gateway.discord.gg/?v=2` with `Upgrade: websocket` and
   `Origin: https://discord.com` (plus a browser-like `User-Agent`).
3. On `hello`: generate RSA-OAEP 2048 keypair (SHA-256) with WebCrypto; send
   `{ "op": "init", "encoded_public_key": base64(SPKI) }`; start heartbeats every
   `heartbeat_interval` ms (`{ "op": "heartbeat" }`).
4. On `nonce_proof`: decrypt `encrypted_nonce` (RSA-OAEP SHA-256) and reply
   `{ "op": "nonce_proof", "proof": base64url(SHA-256(decrypted_nonce)) }`.
5. On `pending_remote_init`: store `fingerprint`; QR payload is
   `https://discord.com/ra/<fingerprint>`; generate an SVG QR code; status becomes `pending`.
6. On `pending_ticket`: decrypt `encrypted_user_payload` (`id:discriminator:avatar:username`);
   status becomes `scanned` with the public user preview.
7. On `pending_login`: POST `https://discord.com/api/v9/users/@me/remote-auth/login` with
   `{ ticket }` and browser-like headers; decrypt `encrypted_token` with the private key; store the
   token in memory, status becomes `ready`; close the WebSocket.
8. Browser polling `GET /api/qr/status?id=...` receives the token exactly once; the DO clears it.
9. Timeout (gateway `timeout_ms` or local expiry), `cancel`, or socket close → `expired` /
   `cancelled` / `error`; a new QR can be generated.

Implementation notes: WebCrypto cannot export a PKCS#1 PEM, so the SPKI public key is exported as
DER and base64-encoded directly; decryption uses `crypto.subtle.decrypt({ name: "RSA-OAEP" }, …)`.

### 4.3 Token entry (fallback)

The login card has a "Use a token instead" switch. Submitting a token calls
`POST /api/token/validate`; the Worker calls `GET https://discord.com/api/v10/users/@me` with the
token and returns the raw user payload on success. The token remains in page memory only.

### 4.4 Login page design (OAuth-style)

- Look and feel of an OAuth authorization screen: centered/ split card with the dismcp mark, heading
  **"Authorize dismcp"**, app permission summary ("Read your servers, messages and manage them on
  your behalf"), scopes-style bullets, and a clear **"Zero storage — your token never leaves your
  device except to call Discord"** badge.
- Primary tab: **QR code** with a large scannable QR, instruction "Scan with the Discord mobile app
  → Settings → Scan QR Code / Login with QR", live states (connecting → waiting → scanned by user →
  success/expired) and a Refresh button.
- Secondary tab: **Token** (password-style field, paste, validate).
- After success: user card (avatar, username, id) and generated config snippets with copy buttons:
  1. Remote URL: `https://dismcp.devbeni.lol/mcp?token=<encoded>` (works in any Streamable HTTP client)
  2. Header variant: URL + `Authorization: Bearer <token>` (recommended; keeps token out of URLs)
  3. Claude Code CLI command
  4. Cursor / generic `mcpServers` JSON
  5. VS Code `.vscode/mcp.json`
  6. opencode `opencode.json` `mcp` entry
  7. stdio bridge: `npx -y mcp-remote "<url>"`
- The token is shown only while the page stays open (never `localStorage`/`sessionStorage`); a
  "Clear token" button wipes it from memory. Copy buttons use the Clipboard API.
- Visual style: dark background, Discord blurple (`#5865F2`) accents, glass cards, subtle grid,
  system font stack, responsive, accessible contrast, focus states, reduced-motion support.

### 4.5 Landing page sections

1. Hero: "Your Discord, in your agent's hands." + badges: `Open source`, `Zero storage`, `Free on
   Cloudflare Workers`; CTA scroll to login and link to GitHub.
2. Login card (`#login`) as above.
3. Features: full REST coverage, raw JSON, QR login, no data stored.
4. Tool catalogue grouped by category.
5. How it works (login → copy config → agent calls tools).
6. Privacy & zero storage section (what is and is not stored).
7. FAQ + ToS/ban disclaimer.
8. Footer: MIT license, GitHub link, "not affiliated with Discord".

No external fonts, scripts, images, or analytics; everything is served from the Worker.

## 5. MCP server

- Package: `agents` (`createMcpHandler`) + `@modelcontextprotocol/server` v2 + `zod` v4.
- Endpoint `/mcp`; stateless; `compatibility_flags: ["nodejs_compat"]`.
- Server metadata: name `dismcp`, version from `package.json`, and `instructions` describing:
  - that the tools proxy the Discord user REST API and return raw JSON;
  - ID format (snowflakes are strings, pass as strings);
  - pagination conventions (`limit`, `before`, `after`, `around`);
  - login guidance when a tool returns the "not connected" message;
  - destructive actions and rate limits.
- `createMcpHandler` factory receives the request; token is extracted per request and captured in
  the tool closures (never shared across requests).
- Tool results: raw Discord JSON serialised as text content (`JSON.stringify(data, null, 2)`);
  Discord error responses become `isError: true` results with status and raw Discord error body.
  Successful `204 No Content` returns `{ "ok": true, "status": 204 }`.
- Rate limits: on `429`, read `retry_after` and retry up to 2 times when ≤ 5 s, otherwise return an
  error result containing `retry_after`.

### 5.1 Tool catalogue (names; all return raw data)

**Account & relationships**
- `discord_get_me`
- `discord_get_user` (`user_id`)
- `discord_list_guilds` (`limit`, `before`, `after`, `with_counts`)
- `discord_list_dms`
- `discord_create_dm` (`recipient_id`)
- `discord_list_relationships`
- `discord_send_friend_request` (`user_id`, optional `discriminator`)
- `discord_remove_relationship` (`user_id`)
- `discord_get_invite` (`code`, `with_counts`, `with_expiration`)

**Guilds**
- `discord_get_guild` (`guild_id`, `with_counts`)
- `discord_modify_guild` (`guild_id`, optional `name`, `description`, `preferred_locale`, `system_channel_id`, `rules_channel_id`, `public_updates_channel_id`, `verification_level`, `explicit_content_filter`, `afk_timeout`, `afk_channel_id`, `icon` (data URI), `owner_id`, `splash`, `discovery_splash`, `banner`)
- `discord_list_guild_channels` (`guild_id`)
- `discord_list_guild_members` (`guild_id`, `limit`, `after`)
- `discord_search_guild_members` (`guild_id`, `query`, `limit`)
- `discord_get_guild_member` (`guild_id`, `user_id`)
- `discord_list_guild_roles` (`guild_id`)
- `discord_list_guild_emojis` (`guild_id`)
- `discord_list_guild_invites` (`guild_id`)
- `discord_list_guild_bans` (`guild_id`, `limit`, `before`, `after`)
- `discord_get_guild_ban` (`guild_id`, `user_id`)
- `discord_get_guild_audit_log` (`guild_id`, `user_id`, `action_type`, `before`, `after`, `limit`)
- `discord_list_active_threads` (`guild_id`)

**Channels**
- `discord_get_channel` (`channel_id`)
- `discord_create_guild_channel` (`guild_id`, `name`, `type`, optional `topic`, `parent_id`, `position`, `nsfw`, `rate_limit_per_user`, `bitrate`, `user_limit`, `permission_overwrites`)
- `discord_modify_channel` (`channel_id`, optional fields: `name`, `type`, `topic`, `nsfw`, `rate_limit_per_user`, `bitrate`, `user_limit`, `position`, `parent_id`, `permission_overwrites`, `rtc_region`, `video_quality_mode`, `default_auto_archive_duration`, `flags`)
- `discord_delete_channel` (`channel_id`)
- `discord_create_invite` (`channel_id`, optional `max_age`, `max_uses`, `temporary`, `unique`, `target_type`, `target_user_id`, `target_application_id`)
- `discord_list_pins` (`channel_id`)
- `discord_pin_message` (`channel_id`, `message_id`)
- `discord_unpin_message` (`channel_id`, `message_id`)
- `discord_start_thread` (`channel_id`, `name`, optional `type` 11/12, `auto_archive_duration`, `rate_limit_per_user`, and `message_id` to start from a message)
- `discord_join_thread` (`channel_id`)
- `discord_leave_thread` (`channel_id`)

**Messages**
- `discord_get_messages` (`channel_id`, `limit`, `before`, `after`, `around`)
- `discord_get_message` (`channel_id`, `message_id`)
- `discord_search_messages` (`guild_id`, optional `content`, `channel_id`, `author_id`, `mentions`, `has`, `max_id`, `min_id`, `limit`, `offset`, `sort_by`, `sort_order`)
- `discord_send_message` (`channel_id`, `content` or `embeds`, optional `tts`, `message_reference` (reply), `allowed_mentions`, `sticker_ids`, `flags`)
- `discord_edit_message` (`channel_id`, `message_id`, optional `content`, `embeds`, `flags`, `allowed_mentions`)
- `discord_delete_message` (`channel_id`, `message_id`)
- `discord_add_reaction` (`channel_id`, `message_id`, `emoji`)
- `discord_remove_own_reaction` (`channel_id`, `message_id`, `emoji`)
- `discord_list_reactions` (`channel_id`, `message_id`, `emoji`, `limit`, `after`)
- `discord_trigger_typing` (`channel_id`)

**Members, roles, moderation**
- `discord_modify_guild_member` (`guild_id`, `user_id`, optional `nick`, `roles`, `mute`, `deaf`, `channel_id`, `communication_disabled_until`)
- `discord_kick_member` (`guild_id`, `user_id`)
- `discord_ban_member` (`guild_id`, `user_id`, optional `delete_message_seconds`)
- `discord_unban_member` (`guild_id`, `user_id`)
- `discord_add_member_role` (`guild_id`, `user_id`, `role_id`)
- `discord_remove_member_role` (`guild_id`, `user_id`, `role_id`)
- `discord_create_role` (`guild_id`, `name`, optional `permissions`, `color`, `hoist`, `mentionable`, `icon`, `unicode_emoji`)
- `discord_modify_role` (`guild_id`, `role_id`, optional `name`, `permissions`, `color`, `hoist`, `mentionable`, `icon`, `unicode_emoji`, `position`)
- `discord_delete_role` (`guild_id`, `role_id`)

**Escape hatch**
- `discord_api_request` (`method`: GET/POST/PUT/PATCH/DELETE, `path`: `/…` relative to
  `https://discord.com/api/v10`, optional `query` object, optional `body` JSON) — for any endpoint not
  covered above. Path is validated to start with `/` and not contain a scheme or host.

### 5.2 Error messages for the agent

- Missing token: `Discord account not connected. Ask the user to open https://dismcp.devbeni.lol/#login, sign in with QR code or a token, then update the MCP config (or add the Authorization header / ?token= to the MCP server URL).`
- 401/403: same link, plus the HTTP status and Discord's raw error payload.
- Other errors: `Discord API error (HTTP <status>): <raw body>`.

## 6. Security & privacy

- Never log `Authorization`, `X-Discord-Token`, query `token`, or decrypted payloads. A small
  `redactToken` helper is used in any diagnostic error path.
- `Cache-Control: no-store` on `/api/*`, `/mcp`, and `/health`.
- QR DO has a hard expiry (gateway timeout, max 5 min) and closes its WebSocket on completion,
  cancellation, or timeout; timers are cleared.
- `/api/qr/status` requires the unguessable random DO ID and returns the token at most once.
- API responses include `X-Content-Type-Options: nosniff`; no CORS headers are added to `/api/*`
  (same-origin only). `/mcp` CORS is limited to localhost/workers.dev/custom domain origins via the
  handler's `allowedOriginHostnames`.
- Request body size limits on JSON endpoints (e.g. 64 KiB for validate).
- Discord user tokens grant full account access; the UI warns not to share the generated config/URL.

## 7. Open source

- `LICENSE`: MIT (year 2026, devbeni).
- `README.md` (English): description, highlights (free, open source, zero storage), architecture
  diagram, self-hosting steps (`npm install`, `wrangler login`, `wrangler deploy`, custom domain),
  MCP client setup, tool list, privacy, disclaimer, contributing.
- Landing page links to the public GitHub repository and states "Open source · MIT".
- Repository initialized with git; commits follow feature milestones. Publishing to GitHub happens
  when credentials/remote are available (no `gh` CLI installed at time of writing).

## 8. Wrangler configuration

```jsonc
{
  "name": "dismcp",
  "main": "src/index.ts",
  "compatibility_date": "2026-12-18",
  "compatibility_flags": ["nodejs_compat"],
  "assets": { "directory": "./public", "binding": "ASSETS" },
  "durable_objects": {
    "bindings": [{ "name": "QR_SESSION", "class_name": "QrSession" }]
  },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["QrSession"] }],
  "routes": [{ "pattern": "dismcp.devbeni.lol", "custom_domain": true }],
  "observability": { "enabled": true }
}
```

Asset routing: the Worker handles `/mcp`, `/api/*`, `/health` first via `assets.run_worker_first`,
and falls back to `env.ASSETS.fetch(request)` for static files; unknown non-API routes return
`index.html` (if `not_found_handling` is not used, the Worker implements the SPA fallback).

## 9. Testing & verification

- **Unit tests (Vitest, node environment):**
  - QR crypto: RSA key generation, decrypt round-trip, nonce proof equals base64url(SHA-256).
  - Token extraction precedence and redaction.
  - Discord REST client: URL/query building, raw body passthrough, 204/429/401/error handling
    with mocked `fetch`.
  - Tool registration: expected tool names exist and schemas accept/reject inputs; missing token
    returns login guidance with `isError`.
- **Local integration:** `wrangler dev` on localhost:8787; curl/JSON-RPC smoke tests for `/health`,
  `/` assets, `/mcp` initialize + tools/list + tools/call (missing token message), `/api/qr/start`
  reaching Discord gateway and producing a QR (validates handshake/crypto over the real network),
  `/api/token/validate` with an invalid token (clean error, no secret leak).
- **Post-deploy verification:** live checks on `https://dismcp.devbeni.lol` (landing, health, MCP
  initialize, tools/list, QR start/status/cancel, invalid token). Full QR login is confirmed by the
  user scanning with their phone.

## 10. Acceptance checklist

- [ ] `https://dismcp.devbeni.lol` serves the landing page with OAuth-style login.
- [ ] QR login: start → scan → confirm → token received once; token-paste fallback validates.
- [ ] Config generator outputs URL, header, Claude Code, Cursor, VS Code, opencode, mcp-remote snippets.
- [ ] `/mcp` responds to stateless Streamable HTTP initialize/tools/list/tools/call.
- [ ] Every listed tool proxies Discord REST and returns raw JSON; missing/invalid token gives the login link.
- [ ] No storage bindings besides the ephemeral `QrSession` DO; no DO storage writes; no token logging.
- [ ] Landing and README highlight zero storage, open source, and the Discord ToS/ban disclaimer.
- [ ] Tests pass, local smoke tests pass, Worker deployed with the custom domain.

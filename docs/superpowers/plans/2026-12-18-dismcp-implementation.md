# dismcp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `dismcp` — an open-source, zero-storage remote MCP server on Cloudflare Workers at `dismcp.devbeni.lol` that proxies the Discord user REST API (raw JSON) with QR/token login.

**Architecture:** One Worker handles `/mcp` (stateless `createMcpHandler`, per-request Discord token), `/api/*` (QR login via an ephemeral `QrSession` Durable Object, token validation), `/health`, and static landing/login assets. No database/KV/R2/DO storage writes.

**Tech Stack:** TypeScript, Cloudflare Workers + Wrangler, `agents` (`createMcpHandler`), `@modelcontextprotocol/server` v2, `zod` v4, `uqr`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-dismcp-design.md`

---

### Task 1: Project scaffold

**Files:** `package.json`, `tsconfig.json`, `wrangler.jsonc`, `vitest.config.ts`, `.gitignore`

- [ ] Write `package.json` with scripts: `dev` (`wrangler dev`), `deploy` (`wrangler deploy`), `test` (`vitest run`), `typecheck` (`tsc --noEmit`).
- [ ] Install dependencies: `agents`, `@modelcontextprotocol/server@2.4.0`, `zod`, `uqr`; dev: `wrangler`, `typescript`, `vitest`, `@cloudflare/workers-types`.
- [ ] Configure `wrangler.jsonc`: name `dismcp`, main `src/index.ts`, `compatibility_date` `2026-12-18`, `nodejs_compat`, assets directory `./public` binding `ASSETS`, DO binding `QR_SESSION` → `QrSession` with `new_sqlite_classes` migration, custom domain route `dismcp.devbeni.lol`.
- [ ] Add `.gitignore` (`node_modules`, `.wrangler`, `.dev.vars`, `dist`).
- [ ] Verify `npx tsc --noEmit` and `npx wrangler --version` work.

### Task 2: QR crypto helpers (TDD)

**Files:** `src/qr/crypto.ts`, `tests/qr-crypto.test.ts`

- [ ] Test: `generateRsaKeyPair()` returns extractable public SPKI base64; `decryptPayload(publicKey, priv, encrypted)` round-trips; `computeNonceProof(nonce)` equals base64url(SHA-256(nonce)) without padding; `parseUserPayload("id:0:avatar:name")` returns fields.
- [ ] Implement with WebCrypto: `generateKey({name:"RSA-OAEP", modulusLength:2048, publicExponent:[1,0,1], hash:"SHA-256"})`, `exportKey("spki")`, `decrypt({name:"RSA-OAEP"}, key, data)`, base64 helpers, `toBase64Url`.
- [ ] Run `npm test -- tests/qr-crypto.test.ts` → PASS; commit.

### Task 3: Token extraction & redaction (TDD)

**Files:** `src/auth.ts`, `tests/auth.test.ts`

- [ ] Tests: precedence `X-Discord-Token` > `Authorization: Bearer/raw` > `?token=`; absent → `null`; `redactToken(text, token)` replaces token with `***`; `loginRequiredMessage()` contains `https://dismcp.devbeni.lol/#login` and zero-storage context.
- [ ] Implement `extractToken(request)`, `redactToken`, `loginRequiredMessage`, `authErrorResult(status, body, token)` returning MCP tool-result shape `{ isError: true, content: [{ type: "text", text }] }`.
- [ ] Run tests → PASS; commit.

### Task 4: Discord REST client (TDD)

**Files:** `src/discord/client.ts`, `tests/discord-client.test.ts`

- [ ] Tests with mocked `fetch`: builds `https://discord.com/api/v10` + path + filtered query; sends raw `Authorization` and browser-like headers; returns raw parsed JSON; 204 returns `{ ok: true, status: 204 }`; 429 with `retry_after` ≤ 5 retries then succeeds, > 5 or repeated returns error; 401/403 → auth error result; other errors include status + raw body; path validation for raw endpoint (must start `/`, no `//host`).
- [ ] Implement `DiscordClient` class / `discordRequest(token, method, path, { query, body })` returning `{ ok: true, data } | { ok: false, result }`.
- [ ] Run tests → PASS; commit.

### Task 5: MCP server & tool catalogue (TDD)

**Files:** `src/mcp/server.ts`, `src/mcp/tools/{account,guilds,channels,messages,moderation,raw}.ts`, `src/mcp/instructions.ts`, `tests/tools.test.ts`

- [ ] Inspect `agents/mcp/server` + `@modelcontextprotocol/server` v2 types in `node_modules` to confirm `createMcpHandler(factory)` context shape and tool registration API.
- [ ] Write tool modules registering all tools from spec §5.1 via a shared helper (Zod raw shapes, calls `discordRequest(token, …)`, returns raw JSON text, `isError` on failure).
- [ ] Implement `createDiscordMcpServer(token)` returning `McpServer` with name `dismcp`, version, `instructions`, and all tools; `createMcpHandler` in Worker extracts request token per request.
- [ ] Tests: tool list contains expected names (≈45+), a representative tool with missing token returns login link, mocked fetch returns raw JSON.
- [ ] Run tests → PASS; commit.

### Task 6: QrSession Durable Object & API routes (TDD for pure parts)

**Files:** `src/qr/session.ts`, `src/qr/gateway.ts` (pure message handler helpers for testability), `tests/qr-gateway.test.ts`

- [ ] Gateway helper: handle `hello` (init payload + heartbeat), `nonce_proof` (proof), `pending_remote_init` (QR URL), `pending_ticket` (parse user), `pending_login` (ticket); timeout/close states.
- [ ] DO `QrSession`: `/start` opens outbound WS via `fetch("https://remote-auth-gateway.discord.gg/?v=2", { headers: { Upgrade: "websocket", Origin: "https://discord.com", "User-Agent": "Mozilla/5.0 ..." } })`, accepts `response.webSocket`, handles messages, heartbeats, request to `/api/v9/users/@me/remote-auth/login` with headers, decrypts token, stores status in memory only, returns once on `/status`, `/cancel` closes. No `ctx.storage` calls.
- [ ] Generate QR SVG with `uqr` (`renderSVG`) for `https://discord.com/ra/<fingerprint>`.
- [ ] Tests for gateway helper → PASS; commit.

### Task 7: Worker entry & routing (TDD for helpers)

**Files:** `src/index.ts`, `tests/worker.test.ts`

- [ ] Route `/health`, `/api/token/validate` (POST, 64 KiB limit, validate via Discord `/users/@me` raw response), `/api/qr/start|status|cancel` through DO, `/mcp` via `createMcpHandler`, static assets fallback, SPA fallback.
- [ ] Security headers on HTML; `Cache-Control: no-store` for API/MCP/health; `allowedOriginHostnames` for `/mcp` including `dismcp.devbeni.lol`, localhost, workers.dev; CORS restricted.
- [ ] Tests: helper routing/headers and token validation behavior with mocked fetch.
- [ ] Run `npx wrangler dev` locally and smoke test `/health`, `/`, `/mcp` initialize/tools/list, `/api/qr/start` (real Discord handshake), `/api/token/validate` invalid token.
- [ ] Commit.

### Task 8: Landing page & OAuth-style login UI

**Files:** `public/index.html`, `public/styles.css`, `public/app.js`, `public/favicon.svg`

- [ ] Build dark OAuth-style UI: hero, badges (Open source, Zero storage, Free), `#login` authorization card ("Authorize dismcp") with QR tab (default) + token fallback tab, live states, user card, config generator (URL, header, Claude Code CLI, Cursor JSON, VS Code, opencode, mcp-remote) with copy buttons; token kept in memory only.
- [ ] Landing sections: features, tool catalogue, how it works, privacy/zero-storage, FAQ + Discord ToS disclaimer, footer (MIT, GitHub link).
- [ ] Add CSP/meta, responsive design, no external assets.
- [ ] Test locally in browser/wrangler dev (at least HTTP + JS syntax check); commit.

### Task 9: Open-source docs & LICENSE

**Files:** `README.md`, `LICENSE`, `.github/workflows/ci.yml` (optional)

- [ ] MIT `LICENSE` (2026, devbeni).
- [ ] English `README.md`: highlights, architecture, setup/self-host, MCP client configs, tool catalogue, privacy, disclaimer, contributing, GitHub link.
- [ ] Commit.

### Task 10: Full verification & deploy

- [ ] `npm test`, `npx tsc --noEmit`, `npx wrangler deploy --dry-run` pass.
- [ ] `npx wrangler login` (user approves in browser), `npx wrangler deploy`.
- [ ] Verify live endpoints at `https://dismcp.devbeni.lol` (landing, health, MCP initialize/tools/list, QR start/status/cancel, invalid token handling).
- [ ] Ask user to test full QR login with Discord mobile app; fix if needed.
- [ ] Final commit & summary.

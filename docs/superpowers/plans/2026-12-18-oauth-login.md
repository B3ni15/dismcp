# OAuth Login Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An MCP client adds `/mcp` with no token and signs the user in on our page through OAuth.

**Architecture:** Stateless OAuth 2.1 inside the existing Worker. Client IDs, codes and access tokens are AES-GCM blobs. Pure modules under `src/oauth/` (no `cloudflare:` imports, so vitest can load them); `src/index.ts` only wires them.

**Tech Stack:** Cloudflare Workers, WebCrypto, vitest, plain JS pages.

**Spec:** `docs/superpowers/specs/2026-12-18-oauth-login-design.md`

## Global Constraints

- No storage, no new dependencies.
- Secret `TOKEN_KEY`: 32 random bytes, base64. Access token prefix `dmcp_`. Code lifetime 60 s. PKCE `S256` only.
- Manual `X-Discord-Token`, `Authorization: Bearer`, `?token=` keep working.
- Pages obey `HTML_CSP` (no inline script or style).

## Review Focus

- `TOKEN_KEY` missing: raw-token MCP calls still work; OAuth endpoints answer 503 `server_error`.
- Loopback redirect with a different port than registered: accepted. Different path or host: rejected.
- `redirect_uri` that already has a query, plus `state`: both preserved in the redirect back.
- Huge registration (many or long URIs): 400, so `client_id` never overflows a URL (max 5 URIs, 512 chars each, name 100).
- `/token` sent as `application/x-www-form-urlencoded` (what real clients do), with a wrong verifier: 400 `invalid_grant`.

---

### Task 1: Sealed blobs

**Files:** Create `src/oauth/seal.ts`, `tests/oauth-seal.test.ts`

**Produces:**
- `type Purpose = "client" | "code" | "access"`
- `seal(key: string, purpose: Purpose, data: object): Promise<string>` (base64url of IV + ciphertext; purpose is AES-GCM additional data)
- `unseal<T>(key: string, purpose: Purpose, blob: string): Promise<T | null>`

- [ ] Test: round trip returns the object; wrong purpose, wrong key, one changed character and garbage each return `null`; two seals of the same data differ.
- [ ] Run `npm test`, see FAIL. Implement. See PASS.
- [ ] Commit `feat: add sealed blob helpers for OAuth`.

### Task 2: OAuth endpoints

**Files:** Create `src/oauth/redirect.ts`, `src/oauth/server.ts`, `tests/oauth-server.test.ts`; modify `src/env.ts` (`TOKEN_KEY?: string`)

**Consumes:** Task 1; `validateDiscordToken`, `readJsonBody`, `jsonResponse`.

**Produces:**
- `isAllowedRedirectUri(uri: string): boolean`, `matchesRedirectUri(registered: string[], uri: string): boolean`
- `handleOAuth(request: Request, key: string | undefined, fetchImpl?: typeof fetch): Promise<Response | null>` (`null` = not an OAuth path)

Routes and responses:
- `GET /.well-known/oauth-protected-resource` and `.../mcp`: `{resource: origin + "/mcp", authorization_servers: [origin]}`
- `GET /.well-known/oauth-authorization-server`: issuer, `/authorize`, `/token`, `/register`, `response_types_supported: ["code"]`, `grant_types_supported: ["authorization_code"]`, `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported: ["none"]`
- `POST /register`: 201 `{client_id, client_name, redirect_uris, token_endpoint_auth_method: "none"}`; bad input 400 `invalid_redirect_uri` / `invalid_client_metadata`
- `GET /api/oauth/client?client_id=&redirect_uri=`: `{client_name, redirect_host, trusted}`; `trusted` = loopback or `claude.ai`; bad pair 400
- `POST /api/oauth/approve` `{client_id, redirect_uri, state?, code_challenge, code_challenge_method, discord_token}`: `{redirect_to}`; bad client/URI/PKCE 400, Discord rejects 401
- `POST /token` (form): `{access_token, token_type: "Bearer"}`; errors `unsupported_grant_type`, `invalid_grant`
- CORS `*` and `OPTIONS` 204 on metadata, `/register`, `/token` only. All `no-store`.

- [ ] Tests: `full flow` (register → client info → approve with fake fetch → token; `unseal(access)` holds the Discord token); redirect rules (`https`, `http://localhost:1/cb`, `cursor://x` allowed; `javascript:`, `data:`, `file:`, `http://evil.com` rejected); expired code (fake timers, 61 s); wrong `redirect_uri` at `/token`; plus every Review Focus line that concerns these routes.
- [ ] FAIL, implement, PASS. Commit `feat: add stateless OAuth endpoints`.

### Task 3: Protect `/mcp` and wire the Worker

**Files:** Create `src/oauth/mcp-auth.ts`, `tests/oauth-mcp-auth.test.ts`; modify `src/index.ts`, `src/auth.ts`, `src/mcp/instructions.ts`, `wrangler.jsonc` (add `"run_worker_first"` already true: no change needed), `.gitignore` (`.dev.vars`), `tests/auth.test.ts`, `tests/discord-client.test.ts`

**Consumes:** `unseal`, `extractToken`, `handleOAuth`.

**Produces:** `authorizeMcp(request: Request, key: string | undefined): Promise<{token: string} | {response: Response}>`

- No token, or `dmcp_` that does not unseal: 401, `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp"` (add `error="invalid_token"` for a bad one), CORS headers, `WWW-Authenticate` exposed.
- `dmcp_` valid: Discord token. Anything else: as is.
- `index.ts`: call `handleOAuth` first; on `/mcp` (not `OPTIONS`) call `authorizeMcp`, then hand the handler a request with `X-Discord-Token` set to the result.
- `LOGIN_URL` becomes `https://dismcp.devbeni.lol/#connect`; messages say: re-authenticate dismcp in the MCP client (Claude Code: `/mcp`).

- [ ] Tests for the four cases above, plus raw token with no `TOKEN_KEY`.
- [ ] FAIL, implement, PASS, `npm run typecheck`. Commit `feat: require auth on /mcp and serve OAuth`.

### Task 4: Sign-in page and landing page

**Files:** Create `public/authorize/index.html`, `public/authorize/authorize.js`; modify `public/index.html`, `public/app.js`, `public/styles.css`

- `authorize/`: move the login card and QR/token code out of `index.html` / `app.js`. On load call `/api/oauth/client`; show client name and redirect host, a warning when `trusted` is false. After sign-in show the Discord user with **Allow** and **Cancel**. Allow posts to `/api/oauth/approve` and does `location.assign(redirect_to)`; Cancel redirects with `error=access_denied` and `state`. Bad parameters show an error and no sign-in.
- `/`: card `id="connect"` with `claude mcp add --transport http dismcp https://dismcp.devbeni.lol/mcp`, the plain URL, copy buttons, and "Your client will open the sign-in page." Remove "Sign in" from the nav; fix hero, "How it works", privacy and FAQ text. `app.js` keeps only copy buttons.

- [ ] Implement.
- [ ] `npm run dev` with a throwaway key in `.dev.vars`; in the browser check `/`, a registered `/authorize` URL, and a broken one; no console errors.
- [ ] Commit `feat: move login to the OAuth page`.

### Task 5: Docs

**Files:** `README.md`, `public/docs/index.html`, `public/privacy/index.html`, `public/terms/index.html`

- [ ] Lead with the one-line add command; keep manual token setup as "advanced"; replace `#login` links with `/#connect`; document `wrangler secret put TOKEN_KEY` and revocation; privacy page says the client stores an encrypted copy of the Discord token.
- [ ] `grep -rn "#login" README.md public src tests` prints nothing. `npm test` passes. Commit `docs: describe OAuth sign-in`.

## Deploy (user's step)

`npx wrangler secret put TOKEN_KEY`, then `npm run deploy`.

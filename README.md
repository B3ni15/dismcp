# dismcp

Open-source, zero-storage remote MCP servers on Cloudflare Workers, all on one domain: **https://mcp.devbeni.lol**

| | Server | Address | Sign in with | Tools |
|---|---|---|---|---|
| <img src="public/icons/discord.png" width="48" alt=""> | **Discord** | `https://mcp.devbeni.lol/discord/mcp` | QR code from the Discord app, or a token | 53 |
| <img src="public/icons/unifi.png" width="48" alt=""> | **UniFi** | `https://mcp.devbeni.lol/unifi/mcp` | API key from UniFi Site Manager | 22 |

```bash
claude mcp add --transport http discord https://mcp.devbeni.lol/discord/mcp
claude mcp add --transport http unifi https://mcp.devbeni.lol/unifi/mcp
```

Then run `/mcp` in Claude Code and choose **Authenticate**. Other clients with OAuth support need only the address. Full documentation: https://mcp.devbeni.lol

The original address, `https://dismcp.devbeni.lol/mcp`, still works for Discord.

> **Disclaimer:** not affiliated with Discord Inc. or Ubiquiti Inc. Automating a Discord user account (a "self-bot") can violate Discord's Terms of Service and may end in a permanent ban. See the [Terms of Service](https://mcp.devbeni.lol/terms/).

## How it works

```
MCP client ──(HTTPS + credential per request)──▶ Worker ─┬─ /discord/mcp ──▶ https://discord.com/api/v10
                                                         └─ /unifi/mcp ────▶ https://api.ui.com
Sign-in page ◀── token delivered once ── QrSession Durable Object (memory only)
```

| Part | Location |
|---|---|
| Router | `src/index.ts` |
| The list of servers: address, credential, validation | `src/services.ts` |
| MCP server setup | `src/mcp/server.ts` |
| Discord tools and client | `src/mcp/tools/*`, `src/discord/client.ts` |
| UniFi tools and client | `src/unifi/*` |
| OAuth, one issuer per server | `src/oauth/*` |
| Discord QR sign-in | `src/qr/*` |
| Docs, sign-in page, legal pages, icons | `public/` |

Nothing is written to a database, KV, R2 or Durable Object storage, and there are no cookies or analytics. Cloudflare Workers Logs (invocation logs) are enabled; they record request metadata including the URL, so prefer a header or OAuth over `?token=`. OAuth client IDs, codes (60 s) and access tokens are encrypted values bound to one server.

## Discord limits

To prevent spam, each Discord account gets about 60 calls a minute, of which 10 may be changes (anything but `GET`). Set in `ratelimits` in `wrangler.jsonc`. Counts are approximate, kept by Cloudflare under a hash of the token.

## Credentials without OAuth

The first one found is used:

1. `X-Discord-Token: <token>` for Discord, `X-API-Key: <key>` for UniFi
2. `Authorization: Bearer <credential>`
3. `?token=<credential>`, which is recorded in request logs

Access tokens cannot be revoked one by one: change your Discord password, delete the UniFi API key, or rotate `TOKEN_KEY` (everyone's).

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
- custom-domain routes for `mcp.devbeni.lol` and the original `dismcp.devbeni.lol` — change them to your domain or remove them to use `workers.dev`;
- `observability`: Cloudflare Workers Logs (invocation logs) enabled.

If you host on another domain, update `SITE_URL` in `src/auth.ts` and `allowedOriginHostnames` in `src/index.ts` so login guidance and CORS point to your deployment.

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
- `pending_ticket` → decrypts `id:discriminator:avatar:username`; the sign-in page shows this account before it is confirmed.
- `pending_login` → `POST https://discord.com/api/v9/users/@me/remote-auth/login` with the ticket, decrypts `encrypted_token`, stores it in memory only. The socket may close during this call. If Discord wants a CAPTCHA, the status is `error` with `error_code: "captcha_required"`. On HTTP 429 the exchange waits as long as Discord asks, up to 90 seconds in total, then ends with `error_code: "rate_limited"`.
- Polling `GET /api/qr/status?id=<id>` delivers the token once; then it is cleared.
- Heartbeats follow `hello.heartbeat_interval`; the session expires using Discord's `timeout_ms` capped at 5 minutes.

## Privacy & security

- **No database:** no D1, KV, R2, cookies, `localStorage`, `sessionStorage` or analytics. Cloudflare Workers Logs (invocation logs) are on and record request metadata, including the URL.
- **Token handling:** tokens are read per request, used only for that API call, never written to storage, never emitted to the console by the app, and redacted (`***`) from error messages. The `?token=` URL form does appear in request logs — prefer a header or OAuth.
- **Headers:** strict Content-Security-Policy (no inline scripts/styles, no third-party origins except Discord's CDN for the avatar), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on MCP/API responses, and `Permissions-Policy` disabling camera, microphone and geolocation.
- **CORS:** browser origins for `/mcp` are restricted to `mcp.devbeni.lol`, `dismcp.devbeni.lol`, `localhost` and `127.0.0.1`; non-browser MCP clients are unaffected.
- **Ephemeral QR session:** random unguessable session ID, one-time RSA key pair, single token delivery, no Durable Object storage writes.
- **Hosting reality:** Cloudflare and Discord process standard network metadata as any host and API provider does, under their own policies. See the [Privacy Policy](https://mcp.devbeni.lol/privacy/) for the full explanation.

## Legal

- [Terms of Service](https://mcp.devbeni.lol/terms/) — acceptable use, Discord automation risk, warranties, liability.
- [Privacy Policy](https://mcp.devbeni.lol/privacy/) — what is processed in memory, what is never collected, third parties, your rights.

## License

[MIT](./LICENSE) © 2026 devbeni. Not affiliated with Discord Inc.

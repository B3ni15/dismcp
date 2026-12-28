# dismcp

Open-source, zero-storage remote MCP servers on Cloudflare Workers, all on one domain: **https://mcp.devbeni.lol**

| | Server | Address | Sign in with | Tools |
|---|---|---|---|---|
| <img src="public/icons/discord.png" width="48" alt=""> | **Discord** | `https://discord.mcp.devbeni.lol/mcp` | QR code from the Discord app, or a token | 53 |
| <img src="public/icons/unifi.png" width="48" alt=""> | **UniFi** | `https://unifi.mcp.devbeni.lol/mcp` | API key from UniFi Site Manager | 91 |
| <img src="public/icons/tiktok.png" width="48" alt=""> | **TikTok** | `https://tiktok.mcp.devbeni.lol/mcp` | QR code from the TikTok app, or cookies | 25 |

```bash
claude mcp add --transport http discord https://discord.mcp.devbeni.lol/mcp
claude mcp add --transport http unifi https://unifi.mcp.devbeni.lol/mcp
claude mcp add --transport http tiktok https://tiktok.mcp.devbeni.lol/mcp
```

Then run `/mcp` in Claude Code and choose **Authenticate**. Other clients with OAuth support need only the address. Full documentation: https://mcp.devbeni.lol

> **Disclaimer:** not affiliated with Discord Inc., Ubiquiti Inc. or TikTok. Automating a Discord user account (a "self-bot") can violate Discord's Terms of Service and may end in a permanent ban. See the [Terms of Service](https://mcp.devbeni.lol/terms/).

## How it works

```
MCP client ──(HTTPS + credential per request)──▶ Worker ─┬─ /discord/mcp ──▶ https://discord.com/api/v10
                                                         ├─ /unifi/mcp ────▶ https://api.ui.com
                                                         └─ /tiktok/mcp ───▶ https://www.tiktok.com (unofficial web API)
Sign-in page ◀── token delivered once ── QrSession Durable Object (memory only)
```

| Part | Location |
|---|---|
| Router | `src/index.ts` |
| The list of servers and their domains | `src/services.ts` |
| Turns a server definition into an MCP server | `src/mcp/service.ts` |
| One folder per server | `src/discord/`, `src/unifi/`, `src/tiktok/` |
| OAuth, one issuer per server | `src/oauth/*` |
| Discord QR sign-in | `src/qr/*` |
| Docs, sign-in page, legal pages, icons | `public/` |

Every server folder has the same files: `service.ts` (the definition), `client.ts`, `instructions.ts`, `icon.ts`, and a `tools/` folder with one file per group. To add a server, copy that shape, list it in `src/services.ts`, and give it a domain in `wrangler.jsonc`.

Nothing is written to a database, KV, R2 or Durable Object storage, and there is no analytics. The only cookie ties a TikTok sign-in to the browser that started it; it lasts 10 minutes at most. Cloudflare Workers Logs (invocation logs) are enabled; they record request metadata including the URL, so prefer a header or OAuth over `?token=`. OAuth client IDs, codes (60 s) and access tokens are encrypted values bound to one server.

## Discord limits

To prevent spam, each Discord account gets about 60 calls a minute, of which 10 may be changes (anything but `GET`). Set in `ratelimits` in `wrangler.jsonc`. Counts are approximate, kept by Cloudflare under a hash of the token.

## Credentials without OAuth

The first one found is used:

1. `X-Discord-Token: <token>` for Discord, `X-API-Key: <key>` for UniFi, `X-TikTok-Token` for TikTok
2. `Authorization: Bearer <credential>`
3. `?token=<credential>`, which is recorded in request logs

Access tokens cannot be revoked one by one: change your Discord password, sign out of TikTok, delete the UniFi API key, or rotate `TOKEN_KEY` (everyone's).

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

### TikTok

No TikTok developer app, client key or client secret is needed. The TikTok server uses TikTok's unofficial web API
(the endpoints tiktok.com itself calls) with the user's own session, obtained by QR code login or by pasting the
Cookie header of a signed-in browser tab. Requests are signed in the Worker with X-Dynosaur, X-Gnarly and X-Bogus.

This is unofficial and can break when TikTok changes its endpoints. Everything goes through the user's account;
writes (likes, follows, comments, messages, uploads, deletes) should always be confirmed with the user first.

### Development

For `npm run dev`, put `TOKEN_KEY=<value>` in `.dev.vars` (git-ignored).

`wrangler.jsonc` contains:

- the Worker name and `src/index.ts` entry point;
- static assets from `./public` bound as `ASSETS` with `run_worker_first: true`;
- the `QR_SESSION` Durable Object binding for `QrSession` and its `v1` SQLite-class migration (storage is never written);
- custom-domain routes: `mcp.devbeni.lol` for the docs and one domain per server, because Claude shows the favicon of the domain as the picture — change them to your domain or remove them to use `workers.dev`;
- `observability`: Cloudflare Workers Logs (invocation logs) enabled.

If you host on another domain, update `SITE_URL` in `src/auth.ts`; login guidance and CORS follow it.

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

## TikTok unofficial API notes

- Sign-in starts at `https://www.tiktok.com/login/qrcode` (cookies `ttwid`, `tt_csrf_token`) and calls the signed
  `passport/web/get_qrcode/` endpoint. Polling uses signed `web-sg.tiktok.com/passport/web/check_qrconnect/` with the
  ticket-guard headers; when confirmed, the `Set-Cookie` headers carry `sessionid` and the session cookie jar is sealed
  into the MCP access token (zero server storage).
- Web API requests are signed from the exact query string, body and browser User-Agent:
  `X-Dynosaur` (query/UA/timestamp binding), `msToken`, `X-Bogus=1` and `X-Gnarly` (ChaCha/TLV).
- The client can call `/api/*` endpoints (profile, videos, feed, comments, likes, favorites, follows), TikTok Studio
  (`/tiktok/creator/...`, `/api/v1/video/upload/auth/`, VOD upload, `/tiktok/web/project/post/v1/`) and the IM HTTP API
  (`im-api-sg.tiktok.com` protobuf commands for conversations, messages, reactions, read receipts).
- `tiktok_api_request` is the escape hatch for any other web endpoint. Some writes and DM sending may need TikTok's
  ticket-guard key and can be refused by TikTok; reads work with cookies only.

## Privacy & security

- **No database:** no D1, KV, R2, `localStorage`, `sessionStorage` or analytics. Cloudflare Workers Logs (invocation logs) are on and record request metadata, including the URL.
- **Token handling:** tokens are read per request, used only for that API call, never written to storage, never emitted to the console by the app, and redacted (`***`) from error messages. The `?token=` URL form does appear in request logs — prefer a header or OAuth.
- **Headers:** strict Content-Security-Policy (no inline scripts/styles, no third-party origins except the CDNs of Discord and TikTok for the avatar), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on MCP/API responses, and `Permissions-Policy` disabling camera, microphone and geolocation.
- **CORS:** browser origins for `/mcp` are restricted to `mcp.devbeni.lol`, the servers' own domains, `localhost` and `127.0.0.1`; non-browser MCP clients are unaffected.
- **Ephemeral QR session:** random unguessable session ID, one-time RSA key pair, single token delivery, no Durable Object storage writes.
- **Hosting reality:** Cloudflare and Discord process standard network metadata as any host and API provider does, under their own policies. See the [Privacy Policy](https://mcp.devbeni.lol/privacy/) for the full explanation.

## Legal

- [Terms of Service](https://mcp.devbeni.lol/terms/) — acceptable use, Discord/TikTok automation risk, warranties, liability.
- [Privacy Policy](https://mcp.devbeni.lol/privacy/) — what is processed in memory, what is never collected, third parties, your rights.

## License

[MIT](./LICENSE) © 2026 devbeni. Not affiliated with Discord Inc., Ubiquiti Inc. or TikTok.

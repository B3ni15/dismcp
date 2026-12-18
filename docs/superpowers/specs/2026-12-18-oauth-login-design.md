# OAuth login for the MCP server (design)

## Intent

A user adds `https://dismcp.devbeni.lol/mcp` to their MCP client with no token.
The client opens our sign-in page, the user logs in with Discord there, and the
client stores the access by itself. No copying tokens into commands.

## Goals

- Standard MCP authorization (OAuth 2.1, PKCE S256, dynamic client registration),
  so Claude Code, claude.ai and other MCP clients work without extra setup.
- The server still stores nothing.
- Manual token setup (`X-Discord-Token`, `Authorization: Bearer`, `?token=`) keeps working.

## Non-goals

- Discord's official OAuth2: it cannot act as the user.
- Per-client revocation, refresh tokens, expiring access.

## Approaches

- **A. Stateless (chosen).** Codes and access tokens are encrypted blobs only the
  server can open. No storage. No per-client revocation.
- **B. `workers-oauth-provider` + KV.** Revocation and expiry, but the server
  stores encrypted data and the privacy promise changes.

## Design

One Worker secret, `TOKEN_KEY` (32 random bytes, base64). AES-GCM, with a
different purpose label for client IDs, codes and access tokens, so one kind
cannot be used as another.

| Route | Behaviour |
|---|---|
| `GET /.well-known/oauth-protected-resource[/mcp]` | Resource metadata |
| `GET /.well-known/oauth-authorization-server` | Server metadata |
| `POST /register` | `client_id` = encrypted `{redirect_uris, client_name}` |
| `GET /authorize` | Sign-in page (QR, token paste as fallback) |
| `POST /api/oauth/approve` | Checks client, redirect URI, PKCE and the Discord token; returns the redirect URL with a code (60 s life) |
| `POST /token` | Checks code, redirect URI, PKCE verifier; returns `access_token` = `dmcp_` + encrypted Discord token |
| `/mcp` | No token, or a bad `dmcp_` token: `401` with `WWW-Authenticate` pointing to the resource metadata. `dmcp_` tokens are decrypted; other values are used as raw Discord tokens. `OPTIONS` is unaffected |

The metadata, `/register` and `/token` endpoints send CORS headers.

## Sign-in page

`public/authorize/`, same styling and QR flow as the current login.

1. Shows the client name and **where access will be sent** (redirect host).
2. User signs in by QR or token.
3. User presses **Allow**; the browser goes back to the client. **Cancel** returns `access_denied`.

## Security

- Anyone can register a client, so a malicious link could ask the user to send
  access to an attacker. The page shows the redirect target prominently and
  warns when it is not this computer or `claude.ai`. Nothing is sent without **Allow**.
- Redirect URIs: `https`, loopback `http`, or app schemes. `javascript:`, `data:`,
  `file:` are rejected. Match is exact, except the port on loopback.
- A code cannot be made single-use without storage. PKCE and the 60 s life limit this.
- Revocation: change the Discord password (that user) or rotate `TOKEN_KEY` (everyone).

## Landing page

The login section and the config generator are removed from `/`. In their place:
the command to add the server (`claude mcp add --transport http dismcp
https://dismcp.devbeni.lol/mcp`), the plain URL for other clients, copy buttons,
and one line saying the client will open the sign-in page. Login exists only on
`/authorize`.

## Behaviour change

A client with no token now gets `401` instead of a tool list with "please log in" errors.

## Also update

README, docs page, landing page (lead with the one-line add command), privacy
page (access token holds the encrypted Discord token on the user's machine),
server instructions and login-required messages.

## Testing

Unit tests for the crypto (tamper, wrong purpose, expiry) and each route,
including a full register → approve → token → `/mcp` run. Then `wrangler dev`
and a real sign-in from Claude Code.

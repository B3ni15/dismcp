/**
 * Stateless OAuth 2.1 authorization server for MCP clients. Client IDs, codes
 * and access tokens are sealed blobs, so nothing is stored.
 */
import { jsonResponse, readJsonBody } from "../http";
import type { Service } from "../mcp/service";
import { DISCORD, SERVICES, endpointsFor, serviceForHost } from "../services";
import { renderSVG } from "uqr";
import type { Env } from "../env";
import { describeRedirect, isAllowedRedirectUri, matchesRedirectUri } from "./redirect";
import { seal, servicePurpose, toBase64Url, unseal } from "./seal";
import type { UpstreamTokens } from "./upstream";

export const ACCESS_TOKEN_PREFIX = "dmcp_";

const REFRESH_TOKEN_PREFIX = "dmcr_";
const STATE_COOKIE = "__Host-signin";
const STATE_TTL_MS = 10 * 60_000;
/** Clients refresh this long before the platform's own expiry. */
const EXPIRY_MARGIN_MS = 60_000;

const CODE_TTL_MS = 60_000;
/** After a QR sign-in the user first looks at the account, then presses Allow. */
const QR_CODE_TTL_MS = 5 * 60_000;
const MAX_REDIRECT_URIS = 5;
const MAX_URI_LENGTH = 512;
const MAX_NAME_LENGTH = 100;
const MAX_STATE_LENGTH = 2048;
const MAX_TOKEN_LENGTH = 32768;
const PKCE_VALUE = /^[A-Za-z0-9._~-]{43,128}$/;

interface Client {
  r: string[];
  n: string;
}

interface Code {
  t: string;
  c: string;
  r: string;
  h: string;
  e: number;
  /** Platform sign-ins only: refresh token and access token expiry. */
  f?: string;
  x?: number;
}

/** What has to survive the trip to the platform's sign-in page. */
interface PendingSignIn {
  c: string;
  r: string;
  h: string;
  s: string | null;
  /** Must match the cookie, so only the browser that pressed the button can finish. For a QR code, its ticket. */
  n: string;
  e: number;
  /** The platform's token of a QR code. */
  q?: string;
}

interface Context {
  env: Partial<Env>;
  fetchImpl: typeof fetch;
}

function oauthError(error: string, description: string, status = 400): Response {
  return jsonResponse({ error, error_description: description }, status);
}

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, MCP-Protocol-Version");
  return new Response(response.body, { status: response.status, headers });
}

function metadata({ pathname: path, origin, hostname }: URL): object | null {
  const endpoints = endpointsFor(hostname);
  if (path === "/.well-known/oauth-protected-resource") path += "/mcp";
  const resource = endpoints.find((entry) => path === `/.well-known/oauth-protected-resource${entry.path}`);
  if (resource) {
    return { resource: origin + resource.path, authorization_servers: [origin + resource.base] };
  }
  // Each service is its own issuer (RFC 8414 path form), so a sign-in can never land on the wrong one.
  const server = endpoints.find((entry) => path === `/.well-known/oauth-authorization-server${entry.base}`);
  if (server) {
    const issuer = origin + server.base;
    return {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      registration_endpoint: `${issuer}/register`,
      response_types_supported: ["code"],
      grant_types_supported: server.service.upstream ? ["authorization_code", "refresh_token"] : ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    };
  }
  return null;
}

async function register(request: Request, key: string): Promise<Response> {
  const parsed = await readJsonBody<{ redirect_uris?: unknown; client_name?: unknown }>(request);
  if (!parsed.ok) return oauthError("invalid_client_metadata", "Body must be a small JSON object.");

  const uris = parsed.body?.redirect_uris;
  if (
    !Array.isArray(uris) ||
    uris.length === 0 ||
    uris.length > MAX_REDIRECT_URIS ||
    !uris.every((uri) => typeof uri === "string" && uri.length <= MAX_URI_LENGTH && isAllowedRedirectUri(uri))
  ) {
    return oauthError("invalid_redirect_uri", "Give 1 to 5 https, loopback http or app-scheme redirect URIs.");
  }
  const name = parsed.body.client_name ?? "MCP client";
  if (typeof name !== "string" || name.length > MAX_NAME_LENGTH) {
    return oauthError("invalid_client_metadata", "client_name must be a string of at most 100 characters.");
  }

  const client: Client = { r: uris as string[], n: name };
  return jsonResponse(
    {
      client_id: await seal(key, "client", client),
      client_name: name,
      redirect_uris: client.r,
      token_endpoint_auth_method: "none",
    },
    201,
  );
}

async function openClient(key: string, clientId: unknown, redirectUri: unknown): Promise<Client | null> {
  if (typeof clientId !== "string" || typeof redirectUri !== "string") return null;
  const client = await unseal<Client>(key, "client", clientId);
  return client && matchesRedirectUri(client.r, redirectUri) ? client : null;
}

async function clientInfo(url: URL, key: string): Promise<Response> {
  const redirectUri = url.searchParams.get("redirect_uri");
  const client = await openClient(key, url.searchParams.get("client_id"), redirectUri);
  if (!client) return oauthError("invalid_request", "Unknown client or redirect URI.");
  return jsonResponse({ client_name: client.n, ...describeRedirect(redirectUri as string) });
}

/** Sends the browser back to the MCP client with an authorization code. */
async function clientRedirect(key: string, service: Service, code: Code, state: unknown): Promise<string> {
  const target = new URL(code.r);
  target.searchParams.set("code", await seal(key, servicePurpose("code", service.id), code));
  if (typeof state === "string") target.searchParams.set("state", state);
  return target.href;
}

function stateCookie(value: string, maxAge: number): string {
  return `${STATE_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
}

function accessExpiry(tokens: UpstreamTokens): number {
  return Date.now() + tokens.expiresIn * 1000 - EXPIRY_MARGIN_MS;
}

interface SignInRequest {
  service: Service;
  pending: PendingSignIn;
  credential: unknown;
}

/** Checks what the sign-in page sends before anything is started. */
async function readSignIn(request: Request, key: string): Promise<SignInRequest | Response> {
  const parsed = await readJsonBody<Record<string, unknown>>(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body ?? {};
  const { client_id, redirect_uri, state, code_challenge, code_challenge_method } = body;

  if (!(await openClient(key, client_id, redirect_uri))) {
    return oauthError("invalid_request", "Unknown client or redirect URI.");
  }
  if (code_challenge_method !== "S256" || typeof code_challenge !== "string" || !PKCE_VALUE.test(code_challenge)) {
    return oauthError("invalid_request", "PKCE with S256 is required.");
  }
  if (state !== undefined && state !== null && (typeof state !== "string" || state.length > MAX_STATE_LENGTH)) {
    return oauthError("invalid_request", "Invalid state.");
  }
  const service = SERVICES.find((entry) => entry.id === body.service);
  if (!service) return oauthError("invalid_request", "Unknown service.");
  return {
    service,
    credential: body.credential,
    pending: {
      c: client_id as string,
      r: redirect_uri as string,
      h: code_challenge,
      s: typeof state === "string" ? state : null,
      n: toBase64Url(crypto.getRandomValues(new Uint8Array(32))),
      e: Date.now() + STATE_TTL_MS,
    },
  };
}

/** The code that hands a finished platform sign-in to the MCP client. */
function upstreamCode(pending: PendingSignIn, tokens: UpstreamTokens, ttl: number): Code {
  return {
    t: tokens.access,
    c: pending.c,
    r: pending.r,
    h: pending.h,
    e: Date.now() + ttl,
    f: tokens.refresh,
    x: accessExpiry(tokens),
  };
}

async function startQr(request: Request, key: string, { env, fetchImpl }: Context): Promise<Response> {
  const signIn = await readSignIn(request, key);
  if (signIn instanceof Response) return signIn;
  const { service, pending } = signIn;
  if (!service.upstream?.qr) return oauthError("invalid_request", "Unknown service.");

  const code = await service.upstream.qr.start(env, pending.n, fetchImpl);
  if (!code) return jsonResponse({ error: `${service.title} did not give a QR code. The sign-in may not be set up yet.` }, 503);
  return jsonResponse({
    id: await seal(key, servicePurpose("qr", service.id), { ...pending, q: code.token }),
    status: "pending",
    qr_svg: renderSVG(code.content, { ecc: "L", border: 2, pixelSize: 8, whiteColor: "#ffffff", blackColor: "#0b0d17" }),
  });
}

async function checkQr(request: Request, key: string, { env, fetchImpl }: Context): Promise<Response> {
  const parsed = await readJsonBody<{ service?: unknown; id?: unknown; code?: unknown }>(request);
  if (!parsed.ok) return parsed.response;
  const service = SERVICES.find((entry) => entry.id === parsed.body?.service);
  const qr = service?.upstream?.qr;
  if (!service?.upstream || !qr) return oauthError("invalid_request", "Unknown service.");
  const id = typeof parsed.body.id === "string" ? parsed.body.id : "";
  const pending = await unseal<PendingSignIn>(key, servicePurpose("qr", service.id), id);
  if (!pending?.q) return jsonResponse({ error: "Invalid sign-in." }, 400);
  if (pending.e < Date.now()) return jsonResponse({ status: "expired" });
  const code = typeof parsed.body.code === "string" ? parsed.body.code.trim().slice(0, 32) : undefined;

  const check = await qr.check(env, pending.q, fetchImpl, code || undefined);
  const nextId = check?.nextToken
    ? await seal(key, servicePurpose("qr", service.id), { ...pending, q: check.nextToken })
    : undefined;
  const reply = (body: Record<string, unknown>) => jsonResponse(nextId ? { ...body, id: nextId } : body);

  if (!check || check.status === "pending") return reply({ status: "pending" });
  if (check.status === "verify") {
    return reply({
      status: "verify",
      message: check.message ?? "TikTok asked to verify it's you. Enter the code TikTok sent.",
      ...(check.error ? { error: check.error } : {}),
    });
  }
  if (check.status === "expired") {
    return reply({ status: "expired", ...(check.error ? { error: check.error } : {}) });
  }
  if (check.ticket !== pending.n) return reply({ status: "error", error: "The answer could not be verified. Get a new QR code." });
  if (check.status === "scanned") return reply({ status: "scanned" });

  const redirectUri = check.redirectUri ?? callbackUrl(request, service);
  const result = await service.upstream.exchange(env, check.code!, redirectUri, fetchImpl);
  if (!result.ok) {
    return reply({ status: "error", error: `${service.title} did not finish the sign-in. Get a new QR code.` });
  }
  return reply({
    status: "ready",
    account: await qr.account(result.tokens.access, fetchImpl),
    redirect_to: await clientRedirect(key, service, upstreamCode(pending, result.tokens, QR_CODE_TTL_MS), pending.s),
  });
}

async function approve(request: Request, key: string, { env, fetchImpl }: Context): Promise<Response> {
  const signIn = await readSignIn(request, key);
  if (signIn instanceof Response) return signIn;
  const { service, pending, credential } = signIn;
  if (service.upstream) {
    const sealed = await seal(key, servicePurpose("state", service.id), pending);
    const target = service.upstream.authorizeUrl(env, callbackUrl(request, service), sealed);
    if (target) {
      const response = jsonResponse({ redirect_to: target });
      response.headers.set("Set-Cookie", stateCookie(pending.n, STATE_TTL_MS / 1000));
      return response;
    }
    // Some upstreams (e.g. TikTok's unofficial API) only offer QR sign-in plus a pasted credential.
    if (!service.validate) return oauthError("server_error", "This sign-in is not set up on the server yet.", 503);
  }
  if (!service.validate) return oauthError("invalid_request", "Unknown service.");

  const token = typeof credential === "string" ? credential.trim() : "";
  if (!token || token.length > MAX_TOKEN_LENGTH) return oauthError("invalid_request", `Missing ${service.credential}.`);

  const valid = await service.validate(token, fetchImpl);
  if (!valid.ok) return jsonResponse({ error: valid.error }, valid.status);

  const data = (valid.data ?? {}) as { credential?: unknown; refresh?: unknown; expiresIn?: unknown };
  const stored = typeof data.credential === "string" ? data.credential : token;
  let code: Code = {
    t: stored,
    c: pending.c,
    r: pending.r,
    h: pending.h,
    e: Date.now() + CODE_TTL_MS,
  };
  if (service.upstream && typeof data.refresh === "string" && typeof data.expiresIn === "number") {
    const tokens = { access: stored, refresh: data.refresh, expiresIn: data.expiresIn };
    code = upstreamCode(pending, tokens, CODE_TTL_MS);
  }
  return jsonResponse({ redirect_to: await clientRedirect(key, service, code, pending.s) });
}

function callbackUrl(request: Request, service: Service): string {
  return `${new URL(request.url).origin}/${service.id}/callback`;
}

/** The platform's sign-in page sends the browser here. */
async function callback(request: Request, key: string, service: Service, { env, fetchImpl }: Context): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const pending = await unseal<PendingSignIn>(key, servicePurpose("state", service.id), query.get("state") ?? "");
  const cookies = (request.headers.get("Cookie") ?? "").split(/;\s*/);
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Set-Cookie": stateCookie("", 0) };
  if (!pending || pending.e < Date.now() || !cookies.includes(`${STATE_COOKIE}=${pending.n}`)) {
    return new Response("This sign-in has expired or was started in another browser. Start again from your MCP client.", {
      status: 400,
      headers: { ...headers, "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" },
    });
  }

  const redirect = (location: string) => new Response(null, { status: 302, headers: { ...headers, Location: location } });
  const fail = (error: string, description: string) => {
    const target = new URL(pending.r);
    target.searchParams.set("error", error);
    target.searchParams.set("error_description", description);
    if (pending.s !== null) target.searchParams.set("state", pending.s);
    return redirect(target.href);
  };

  const platformCode = query.get("code");
  if (!platformCode) return fail("access_denied", "The sign-in was cancelled.");
  const result = await service.upstream!.exchange(env, platformCode, callbackUrl(request, service), fetchImpl);
  if (!result.ok) return fail("server_error", "The platform did not finish the sign-in. Try again.");

  return redirect(await clientRedirect(key, service, upstreamCode(pending, result.tokens, CODE_TTL_MS), pending.s));
}

async function issueTokens(
  key: string,
  service: Service,
  clientId: string,
  access: string,
  refresh?: string,
  expiry?: number,
): Promise<Response> {
  return jsonResponse({
    access_token: ACCESS_TOKEN_PREFIX + (await seal(key, servicePurpose("access", service.id), { t: access, e: expiry })),
    token_type: "Bearer",
    ...(expiry === undefined ? {} : { expires_in: Math.max(0, Math.floor((expiry - Date.now()) / 1000)) }),
    ...(refresh === undefined
      ? {}
      : {
          refresh_token:
            REFRESH_TOKEN_PREFIX + (await seal(key, servicePurpose("refresh", service.id), { f: refresh, c: clientId })),
        }),
  });
}

/**
 * shortcut: nothing is stored, so two refreshes at the same moment, or a lost answer, end the sign-in when the
 * platform rotates its token. Add a Durable Object per sign-in if that happens in practice.
 */
async function refresh(form: URLSearchParams, key: string, service: Service, { env, fetchImpl }: Context): Promise<Response> {
  const sealed = form.get("refresh_token") ?? "";
  const grant = sealed.startsWith(REFRESH_TOKEN_PREFIX)
    ? await unseal<{ f: string; c: string }>(
        key,
        servicePurpose("refresh", service.id),
        sealed.slice(REFRESH_TOKEN_PREFIX.length),
      )
    : null;
  if (!grant || form.get("client_id") !== grant.c) return oauthError("invalid_grant", "The refresh token is invalid.");

  const result = await service.upstream!.refresh(env, grant.f, fetchImpl);
  if (result.ok) {
    return issueTokens(key, service, grant.c, result.tokens.access, result.tokens.refresh, accessExpiry(result.tokens));
  }
  return result.rejected
    ? oauthError("invalid_grant", "The sign-in is no longer valid. Sign in again.")
    : oauthError("temporarily_unavailable", "The platform could not refresh the sign-in. Try again later.", 503);
}

async function token(request: Request, key: string, service: Service, context: Context): Promise<Response> {
  const text = await request.text();
  if (text.length > 16 * 1024) return oauthError("invalid_request", "Request body too large.", 413);
  const form = new URLSearchParams(text);

  if (service.upstream && form.get("grant_type") === "refresh_token") return refresh(form, key, service, context);
  if (form.get("grant_type") !== "authorization_code") {
    return oauthError("unsupported_grant_type", "This grant type is not supported.");
  }
  const code = await unseal<Code>(key, servicePurpose("code", service.id), form.get("code") ?? "");
  const verifier = form.get("code_verifier") ?? "";
  const invalid = () => oauthError("invalid_grant", "The code is invalid or expired.");
  if (!code || code.e < Date.now() || !PKCE_VALUE.test(verifier)) return invalid();
  if (form.get("client_id") !== code.c || form.get("redirect_uri") !== code.r) return invalid();

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  if (toBase64Url(new Uint8Array(digest)) !== code.h) return invalid();

  return issueTokens(key, service, code.c, code.t, code.f, code.x);
}

type Handler = (key: string) => Promise<Response>;

/** Returns null when the path is not an OAuth endpoint. */
export async function handleOAuth(
  request: Request,
  key: string | undefined,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  env: Partial<Env> = {},
): Promise<Response | null> {
  const context: Context = { env, fetchImpl };
  const url = new URL(request.url);
  const path = url.pathname;
  const document = metadata(url);
  const service = SERVICES.find((entry) => path.startsWith(`/${entry.id}/`));
  const endpoint = service ? path.slice(service.id.length + 1) : path;

  let method = "POST";
  let cors = false;
  let handler: Handler;
  if (document) {
    method = "GET";
    cors = true;
    handler = async () => jsonResponse(document);
  } else if (endpoint === "/register") {
    cors = true;
    handler = (secret) => register(request, secret);
  } else if (endpoint === "/token") {
    cors = true;
    handler = (secret) => token(request, secret, service ?? serviceForHost(url.hostname) ?? DISCORD, context);
  } else if (service?.upstream && endpoint === "/callback") {
    method = "GET";
    handler = (secret) => callback(request, secret, service, context);
  } else if (path === "/api/oauth/client") {
    method = "GET";
    handler = (secret) => clientInfo(url, secret);
  } else if (path === "/api/oauth/approve") {
    handler = (secret) => approve(request, secret, context);
  } else if (path === "/api/oauth/qr/start") {
    handler = (secret) => startQr(request, secret, context);
  } else if (path === "/api/oauth/qr/status") {
    handler = (secret) => checkQr(request, secret, context);
  } else {
    return null;
  }

  let response: Response;
  if (cors && request.method === "OPTIONS") response = new Response(null, { status: 204 });
  else if (request.method !== method) response = jsonResponse({ error: "Method not allowed." }, 405);
  else if (!key) response = oauthError("server_error", "OAuth is not configured: TOKEN_KEY is missing.", 503);
  else response = await handler(key);
  return cors ? withCors(response) : response;
}

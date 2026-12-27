/**
 * Stateless OAuth 2.1 authorization server for MCP clients. Client IDs, codes
 * and access tokens are sealed blobs, so nothing is stored.
 */
import { jsonResponse, readJsonBody } from "../http";
import { DISCORD, MCP_ENDPOINTS, SERVICES, type Service } from "../services";
import { describeRedirect, isAllowedRedirectUri, matchesRedirectUri } from "./redirect";
import { seal, servicePurpose, toBase64Url, unseal } from "./seal";

export const ACCESS_TOKEN_PREFIX = "dmcp_";

const CODE_TTL_MS = 60_000;
const MAX_REDIRECT_URIS = 5;
const MAX_URI_LENGTH = 512;
const MAX_NAME_LENGTH = 100;
const MAX_STATE_LENGTH = 2048;
const MAX_TOKEN_LENGTH = 512;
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

function metadata(path: string, origin: string): object | null {
  if (path === "/.well-known/oauth-protected-resource") path += "/mcp";
  const resource = MCP_ENDPOINTS.find((entry) => path === `/.well-known/oauth-protected-resource${entry.path}`);
  if (resource) {
    return { resource: origin + resource.path, authorization_servers: [origin + resource.base] };
  }
  // Each service is its own issuer (RFC 8414 path form), so a sign-in can never land on the wrong one.
  const server = MCP_ENDPOINTS.find((entry) => path === `/.well-known/oauth-authorization-server${entry.base}`);
  if (server) {
    const issuer = origin + server.base;
    return {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      registration_endpoint: `${issuer}/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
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

async function approve(request: Request, key: string, fetchImpl?: typeof fetch): Promise<Response> {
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
  const token = typeof body.credential === "string" ? body.credential.trim() : "";
  if (!token || token.length > MAX_TOKEN_LENGTH) return oauthError("invalid_request", `Missing ${service.credential}.`);

  const valid = await service.validate(token, fetchImpl);
  if (!valid.ok) return jsonResponse({ error: valid.error }, valid.status);

  const code: Code = {
    t: token,
    c: client_id as string,
    r: redirect_uri as string,
    h: code_challenge,
    e: Date.now() + CODE_TTL_MS,
  };
  const target = new URL(redirect_uri as string);
  target.searchParams.set("code", await seal(key, servicePurpose("code", service.id), code));
  if (typeof state === "string") target.searchParams.set("state", state);
  return jsonResponse({ redirect_to: target.href });
}

async function token(request: Request, key: string, service: Service): Promise<Response> {
  const text = await request.text();
  if (text.length > 16 * 1024) return oauthError("invalid_request", "Request body too large.", 413);
  const form = new URLSearchParams(text);

  if (form.get("grant_type") !== "authorization_code") {
    return oauthError("unsupported_grant_type", "Only authorization_code is supported.");
  }
  const code = await unseal<Code>(key, servicePurpose("code", service.id), form.get("code") ?? "");
  const verifier = form.get("code_verifier") ?? "";
  const invalid = () => oauthError("invalid_grant", "The code is invalid or expired.");
  if (!code || code.e < Date.now() || !PKCE_VALUE.test(verifier)) return invalid();
  if (form.get("client_id") !== code.c || form.get("redirect_uri") !== code.r) return invalid();

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  if (toBase64Url(new Uint8Array(digest)) !== code.h) return invalid();

  return jsonResponse({
    access_token: ACCESS_TOKEN_PREFIX + (await seal(key, servicePurpose("access", service.id), { t: code.t })),
    token_type: "Bearer",
  });
}

type Handler = (key: string) => Promise<Response>;

/** Returns null when the path is not an OAuth endpoint. */
export async function handleOAuth(
  request: Request,
  key: string | undefined,
  fetchImpl?: typeof fetch,
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  const document = metadata(path, url.origin);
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
    handler = (secret) => token(request, secret, service ?? DISCORD);
  } else if (path === "/api/oauth/client") {
    method = "GET";
    handler = (secret) => clientInfo(url, secret);
  } else if (path === "/api/oauth/approve") {
    handler = (secret) => approve(request, secret, fetchImpl);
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

import type { Upstream, UpstreamAccount, UpstreamResult } from "../oauth/upstream";
import { formatPlaintextPassword, parseEncryptionKey, encryptPassword } from "./crypto";
import {
  INSTAGRAM_ASBD_ID,
  INSTAGRAM_ORIGIN,
  INSTAGRAM_UA,
  INSTAGRAM_WEB_APP_ID,
  absorbSetCookies,
  accountFromSession,
  cookieHeader,
  fetchAccountInfo,
  hasLoginCookie,
  parseSession,
  probeAccountInfo,
  serializeSession,
  type InstagramAccountInfo,
  type InstagramSession,
} from "./session";

const LOGIN_PAGE = `${INSTAGRAM_ORIGIN}/accounts/login/`;
const LOGIN_AJAX = `${INSTAGRAM_ORIGIN}/api/v1/web/accounts/login/ajax/`;
const TWO_FACTOR_AJAX = `${INSTAGRAM_ORIGIN}/api/v1/web/accounts/login/ajax/two_factor/`;
const TIMEOUT_MS = 20_000;
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface InstagramTwoFactorInfo {
  username?: string;
  two_factor_identifier: string;
  sms_two_factor_on?: boolean;
  totp_two_factor_on?: boolean;
  whatsapp_two_factor_on?: boolean;
  obfuscated_phone_number?: string;
  obfuscated_phone_number_2?: string;
  show_trusted_device_option?: boolean;
  eligible_for_multiple_totp?: boolean;
  is_in_sowa_experience?: boolean;
  encrypted_context?: string;
  [key: string]: unknown;
}

export interface PasswordLoginState {
  username: string;
  cookies: Record<string, string>;
  csrfToken: string;
  deviceId?: string;
  ajaxHash?: string;
  twoFactorIdentifier: string;
  twoFactorInfo: InstagramTwoFactorInfo;
}

export interface PasswordLoginSuccess {
  status: "ok";
  credential: string;
  account: UpstreamAccount;
}
export interface PasswordLoginTwoFactor {
  status: "two_factor";
  state: PasswordLoginState;
  message: string;
  twoFactorIdentifier: string;
  totp: boolean;
  sms: boolean;
  maskedPhone?: string;
}
export interface PasswordLoginFailure {
  status: "error";
  httpStatus: number;
  error: string;
}
export type PasswordLoginResult = PasswordLoginSuccess | PasswordLoginTwoFactor | PasswordLoginFailure;

interface LoginResponse {
  authenticated?: boolean;
  status?: string;
  userId?: string | number;
  message?: string;
  error_type?: string;
  two_factor_required?: boolean;
  two_factor_info?: InstagramTwoFactorInfo;
  checkpoint_url?: string;
  checkpoint_required?: boolean;
  require_login?: boolean;
  logged_in_user?: { pk?: string | number; username?: string; full_name?: string };
  user?: { pk?: string | number; username?: string; full_name?: string };
  [key: string]: unknown;
}

function fromBase64UrlText(value: string): string | null {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
    const binary = atob(padded);
    return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

function extractCsrf(html: string): string {
  const match = /"csrf_token"\s*:\s*"([^"]+)"/.exec(html);
  return match?.[1] ?? "";
}

function extractDeviceId(html: string): string | undefined {
  const match = /"device_id"\s*:\s*"([0-9A-Fa-f-]{20,})"/.exec(html);
  return match?.[1];
}

function extractRolloutHash(html: string): string | undefined {
  const match = /"rollout_hash"\s*:\s*"([^"]+)"/.exec(html);
  return match?.[1];
}

async function requestWithJar(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  jar: Record<string, string>,
): Promise<Response> {
  const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  absorbSetCookies(response.headers, jar);
  return response;
}

function webLoginHeaders(
  jar: Record<string, string>,
  csrf: string,
  deviceId?: string,
  ajaxHash?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": INSTAGRAM_UA,
    Accept: "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "Content-Type": "application/x-www-form-urlencoded",
    "X-CSRFToken": csrf,
    "X-Instagram-AJAX": ajaxHash || "1",
    "X-IG-App-ID": INSTAGRAM_WEB_APP_ID,
    "X-ASBD-ID": INSTAGRAM_ASBD_ID,
    "X-IG-WWW-Claim": "0",
    "X-Requested-With": "XMLHttpRequest",
    Origin: INSTAGRAM_ORIGIN,
    Referer: LOGIN_PAGE,
    Cookie: cookieHeader(jar),
  };
  if (deviceId) headers["X-Web-Device-Id"] = deviceId;
  if (jar.mid) headers["X-Mid"] = jar.mid;
  return headers;
}

async function parseLoginResponse(response: Response): Promise<{ body: LoginResponse | null; text: string }> {
  let text = "";
  try {
    text = await response.text();
  } catch {
    text = "";
  }
  if (!text) return { body: null, text };
  try {
    return { body: JSON.parse(text) as LoginResponse, text };
  } catch {
    return { body: null, text };
  }
}

function loginErrorStatus(body: LoginResponse | null, httpStatus: number, text: string): PasswordLoginFailure {
  const message = (body?.message ?? "").trim();
  const errorType = String(body?.error_type ?? "").toLowerCase();
  const lower = `${message} ${errorType} ${text}`.toLowerCase();
  if (lower.includes("please wait a few minutes") || httpStatus === 429) {
    return {
      status: "error",
      httpStatus: 429,
      error: "Instagram rate-limited the login attempt. Wait a few minutes, then try again or use cookies.",
    };
  }
  if (errorType === "bad_password" || (lower.includes("password") && lower.includes("incorrect"))) {
    return { status: "error", httpStatus: 401, error: "Incorrect Instagram username or password." };
  }
  if (errorType === "invalid_user" || lower.includes("invalid_user") || lower.includes("user not found")) {
    return { status: "error", httpStatus: 401, error: "Instagram could not find that username." };
  }
  if (
    body?.checkpoint_required ||
    body?.checkpoint_url ||
    errorType.includes("checkpoint") ||
    lower.includes("checkpoint") ||
    lower.includes("challenge_required")
  ) {
    return {
      status: "error",
      httpStatus: 403,
      error:
        "Instagram asked for a security check (checkpoint) for this login. Open instagram.com, approve the sign-in or complete the check, then use the Cookies tab instead.",
    };
  }
  if (lower.includes("two_factor_required") && !body?.two_factor_info) {
    return {
      status: "error",
      httpStatus: 401,
      error:
        "Instagram requires two-factor verification, but did not send a verification identifier. Open instagram.com, approve the login or use the Cookies tab.",
    };
  }
  if (message) return { status: "error", httpStatus: httpStatus >= 400 ? httpStatus : 401, error: message };
  if (httpStatus >= 400) {
    return {
      status: "error",
      httpStatus,
      error: `Instagram rejected the login (HTTP ${httpStatus}). Check the username and password, or use cookies.`,
    };
  }
  return {
    status: "error",
    httpStatus: 401,
    error: "Instagram did not confirm the login. Check the username and password, or use the Cookies tab.",
  };
}

async function finishPasswordLogin(
  body: LoginResponse,
  jar: Record<string, string>,
  fallbackUsername: string,
  fetchImpl: typeof fetch,
  rolloutHash?: string,
  csrfFallback?: string,
): Promise<PasswordLoginSuccess | PasswordLoginFailure> {
  if (!jar.sessionid) {
    return {
      status: "error",
      httpStatus: 502,
      error: "Instagram accepted the login but did not hand over a sessionid cookie. Try again or use the Cookies tab.",
    };
  }
  const userId = String(body.userId ?? body.logged_in_user?.pk ?? body.user?.pk ?? jar.ds_user_id ?? "");
  const username = body.logged_in_user?.username || body.user?.username || fallbackUsername;
  if (!jar.csrftoken && csrfFallback) jar.csrftoken = csrfFallback;
  const session: InstagramSession = {
    v: 1,
    cookies: jar,
    csrfToken: jar.csrftoken || csrfFallback || "",
    rolloutHash,
    username,
    userId: userId || undefined,
  };
  const info = await fetchAccountInfo(jar, fetchImpl, session.csrfToken);
  if (info) {
    session.username = info.username || session.username;
    session.userId = info.userId || session.userId;
    session.displayName = info.name;
    session.avatar = info.avatar || undefined;
  }
  const account: UpstreamAccount = info
    ? { name: info.name, detail: info.detail, avatar: info.avatar }
    : {
        name: body.logged_in_user?.full_name || body.user?.full_name || username,
        detail: username ? `@${username}` : "",
        avatar: null,
      };
  return {
    status: "ok",
    credential: serializeSession(session),
    account,
  };
}

/** Signs in with an Instagram username and password using the current encrypted web login flow. */
export async function passwordLogin(
  usernameInput: string,
  password: string,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<PasswordLoginResult> {
  const username = usernameInput.trim().replace(/^@+/, "");
  if (!username || !password) {
    return { status: "error", httpStatus: 400, error: "Enter your Instagram username and password." };
  }
  const jar: Record<string, string> = {};
  let csrf = "";
  let deviceId: string | undefined;
  let rolloutHash: string | undefined;
  let encryptionKey: ReturnType<typeof parseEncryptionKey> = null;
  try {
    const page = await requestWithJar(
      fetchImpl,
      LOGIN_PAGE,
      {
        headers: {
          "User-Agent": INSTAGRAM_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      },
      jar,
    );
    const html = await page.text().catch(() => "");
    if (!page.ok && !html) {
      return {
        status: "error",
        httpStatus: page.status >= 500 ? 503 : 502,
        error: `Instagram's login page answered HTTP ${page.status}. Try again later or use cookies.`,
      };
    }
    encryptionKey = parseEncryptionKey(html);
    csrf = jar.csrftoken || extractCsrf(html);
    deviceId = extractDeviceId(html);
    rolloutHash = extractRolloutHash(html);
    if (!csrf) {
      return {
        status: "error",
        httpStatus: 502,
        error: "Could not get a CSRF token from Instagram. Try again or paste cookies instead.",
      };
    }
  } catch {
    return {
      status: "error",
      httpStatus: 503,
      error: "Could not reach Instagram. Check the connection and try again, or paste cookies instead.",
    };
  }

  const timestamp = Math.floor(Date.now() / 1000).toString();
  let encPassword: string;
  try {
    encPassword = encryptionKey
      ? await encryptPassword(password, encryptionKey, timestamp)
      : formatPlaintextPassword(password, timestamp);
  } catch {
    encPassword = formatPlaintextPassword(password, timestamp);
  }

  const form = new URLSearchParams({
    enc_password: encPassword,
    caaF2DebugGroup: "-1",
    isPrivacyPortalReq: "false",
    loginAttemptSubmissionCount: "0",
    optIntoOneTap: "false",
    queryParams: "{}",
    requestUUID: crypto.randomUUID(),
    stopDeletionNonce: "",
    trustedDeviceRecords: "{}",
    username,
  });

  let response: Response;
  try {
    response = await requestWithJar(
      fetchImpl,
      LOGIN_AJAX,
      {
        method: "POST",
        headers: webLoginHeaders(jar, csrf, deviceId, rolloutHash),
        body: form.toString(),
        redirect: "manual",
      },
      jar,
    );
  } catch {
    return {
      status: "error",
      httpStatus: 503,
      error: "Could not reach Instagram. Check the connection and try again, or paste cookies instead.",
    };
  }
  const { body, text } = await parseLoginResponse(response);

  if (body?.two_factor_required && body.two_factor_info?.two_factor_identifier) {
    const info = body.two_factor_info;
    const totp = Boolean(info.totp_two_factor_on);
    const sms = Boolean(info.sms_two_factor_on || info.whatsapp_two_factor_on);
    const maskedPhone = info.obfuscated_phone_number_2 || info.obfuscated_phone_number || undefined;
    const state: PasswordLoginState = {
      username: info.username || username,
      cookies: jar,
      csrfToken: jar.csrftoken || csrf,
      deviceId,
      ajaxHash: rolloutHash,
      twoFactorIdentifier: info.two_factor_identifier,
      twoFactorInfo: info,
    };
    const methods: string[] = [];
    if (totp) methods.push("authenticator app code");
    if (sms) methods.push(`SMS code${maskedPhone ? ` sent to ${maskedPhone}` : ""}`);
    return {
      status: "two_factor",
      state,
      message: methods.length
        ? `Instagram asked for two-factor verification. Enter the ${methods.join(" or ")}.`
        : "Instagram asked for two-factor verification. Enter the code Instagram sent.",
      twoFactorIdentifier: info.two_factor_identifier,
      totp,
      sms,
      maskedPhone,
    };
  }

  if (body?.authenticated === true || (response.ok && body?.status === "ok" && jar.sessionid)) {
    return finishPasswordLogin(body, jar, username, fetchImpl, rolloutHash, csrf);
  }

  return loginErrorStatus(body, response.status, text);
}

/** Continues the web two-factor challenge with the sealed state from passwordLogin. */
export async function twoFactorLogin(
  state: PasswordLoginState,
  codeInput: string,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<PasswordLoginResult> {
  const code = codeInput.trim().replace(/[\s-]+/g, "");
  if (!code) return { status: "error", httpStatus: 400, error: "Enter the verification code first." };
  if (!state?.twoFactorIdentifier || !state.cookies) {
    return { status: "error", httpStatus: 400, error: "The two-factor sign-in state is invalid. Start over." };
  }
  const jar = { ...state.cookies };
  const csrf = state.csrfToken || jar.csrftoken || "";
  if (!jar.csrftoken && csrf) jar.csrftoken = csrf;
  const method = state.twoFactorInfo?.totp_two_factor_on ? "3" : "1";
  const form = new URLSearchParams({
    username: state.username,
    verificationCode: code,
    identifier: state.twoFactorIdentifier,
    queryParams: JSON.stringify({ next: "/" }),
    trust_signal: "true",
    trust_this_device: "1",
    verification_method: method,
  });
  let response: Response;
  try {
    response = await requestWithJar(
      fetchImpl,
      TWO_FACTOR_AJAX,
      {
        method: "POST",
        headers: webLoginHeaders(jar, csrf, state.deviceId, state.ajaxHash),
        body: form.toString(),
        redirect: "manual",
      },
      jar,
    );
  } catch {
    return { status: "error", httpStatus: 503, error: "Could not reach Instagram. Try again." };
  }
  const { body, text } = await parseLoginResponse(response);
  if (body?.authenticated === true || body?.logged_in_user || (response.ok && body?.status === "ok" && jar.sessionid)) {
    return finishPasswordLogin(body ?? {}, jar, state.username, fetchImpl, state.ajaxHash, csrf);
  }
  if (body?.two_factor_required || /two_factor/i.test(String(body?.error_type ?? ""))) {
    const message = (body?.message || "").trim();
    return {
      status: "error",
      httpStatus: 401,
      error: message && !/two.factor/i.test(message)
        ? message
        : "That verification code was not accepted. Check it and try again.",
    };
  }
  return loginErrorStatus(body, response.status, text);
}

function sessionTokens(credential: string): UpstreamResult {
  const session = parseSession(credential);
  if (!hasLoginCookie(session)) return { ok: false, rejected: true };
  const stored = serializeSession(session);
  return { ok: true, tokens: { access: stored, refresh: stored, expiresIn: SESSION_TTL_SECONDS } };
}

/** Cheapest check of a sealed Instagram session: "invalid" signs the MCP client out, "unavailable" does not. */
export async function checkInstagramSession(
  credential: string,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<"ok" | "invalid" | "unavailable"> {
  const session = parseSession(credential);
  if (!hasLoginCookie(session)) return "invalid";
  const probe = await probeAccountInfo(session.cookies, fetchImpl, session.csrfToken);
  return probe.status;
}

async function accountFromCredential(credential: string, fetchImpl: typeof fetch): Promise<UpstreamAccount> {
  const session = parseSession(credential);
  if (session.displayName || session.username) return accountFromSession(session);
  const info: InstagramAccountInfo | null = await fetchAccountInfo(session.cookies, fetchImpl, session.csrfToken);
  if (info) return { name: info.name, detail: info.detail, avatar: info.avatar };
  return { name: "Instagram user", detail: session.username ? `@${session.username}` : "", avatar: session.avatar || null };
}

export const INSTAGRAM_LOGIN: Upstream = {
  // The unofficial web API needs no pre-registered app; password or cookie sign-in happens on our page.
  authorizeUrl: () => null,
  exchange: (_env, code) => {
    const decoded = fromBase64UrlText(code);
    if (!decoded) return Promise.resolve({ ok: false, rejected: true });
    return Promise.resolve(sessionTokens(decoded));
  },
  // A refresh must prove the Instagram session is still alive; a dead session ends the MCP sign-in.
  refresh: async (_env, refreshToken, fetchImpl) => {
    const status = await checkInstagramSession(refreshToken, fetchImpl);
    if (status === "invalid") return { ok: false, rejected: true };
    if (status === "unavailable") return { ok: false, rejected: false };
    return sessionTokens(refreshToken);
  },
};

/** Validates pasted Instagram cookies (used by the Cookies tab). */
export async function validateInstagramCredential(
  credential: string,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<
  | { ok: true; data: { credential: string; refresh: string; expiresIn: number; account: UpstreamAccount } }
  | { ok: false; status: number; error: string }
> {
  const session = parseSession(credential);
  if (!hasLoginCookie(session)) {
    return {
      ok: false,
      status: 400,
      error: "Those cookies have no sessionid. Copy the full Cookie header while signed in to instagram.com.",
    };
  }
  const probe = await probeAccountInfo(session.cookies, fetchImpl, session.csrfToken);
  if (probe.status !== "ok") {
    if (probe.status === "unavailable") {
      return { ok: false, status: 503, error: "Could not reach Instagram to check that session. Try again later." };
    }
    return {
      ok: false,
      status: 401,
      error: "Instagram rejected that session. Sign in to instagram.com again and copy fresh cookies.",
    };
  }
  const info: InstagramAccountInfo = probe.account;
  session.username = info.username || session.username;
  session.userId = info.userId || session.userId || session.cookies.ds_user_id;
  session.displayName = info.name;
  session.avatar = info.avatar || undefined;
  const account: UpstreamAccount = {
    name: info.name,
    detail: info.detail,
    avatar: info.avatar,
  };
  const stored = serializeSession(session);
  return {
    ok: true,
    data: { credential: stored, refresh: stored, expiresIn: SESSION_TTL_SECONDS, account },
  };
}

export type { UpstreamAccount };

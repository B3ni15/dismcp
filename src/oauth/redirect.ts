const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const BLOCKED_SCHEMES = new Set([
  "javascript:",
  "data:",
  "file:",
  "vbscript:",
  "blob:",
  "about:",
  "ftp:",
  "ws:",
  "wss:",
]);

function parse(uri: string): URL | null {
  try {
    return new URL(uri);
  } catch {
    return null;
  }
}

export function isAllowedRedirectUri(uri: string): boolean {
  const url = parse(uri);
  if (!url || uri.includes("#") || BLOCKED_SCHEMES.has(url.protocol)) return false;
  if (url.protocol === "http:") return LOOPBACK_HOSTS.has(url.hostname);
  return true;
}

/** Exact match; on loopback the port may differ (RFC 8252 §7.3). */
export function matchesRedirectUri(registered: string[], uri: string): boolean {
  if (registered.includes(uri)) return true;
  const candidate = parse(uri);
  if (!candidate || candidate.protocol !== "http:" || !LOOPBACK_HOSTS.has(candidate.hostname)) return false;
  candidate.port = "";
  return registered.some((entry) => {
    const url = parse(entry);
    if (!url) return false;
    url.port = "";
    return url.href === candidate.href;
  });
}

/** What the sign-in page shows the user, and whether it needs a warning. */
export function describeRedirect(uri: string): { redirect_host: string; trusted: boolean } {
  const url = new URL(uri);
  const web = url.protocol === "http:" || url.protocol === "https:";
  return {
    redirect_host: web ? url.host : `${url.protocol}//${url.host}`,
    trusted:
      web && (LOOPBACK_HOSTS.has(url.hostname) || (url.protocol === "https:" && url.hostname === "claude.ai")),
  };
}

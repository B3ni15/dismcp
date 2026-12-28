/** TikTok TicketGuard headers, used by some writes (messages, comments, Studio publish). */
import type { TiktokTicketGuard } from "./session";

function pemToBytes(pem: string): Uint8Array {
  const base64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const binary = atob(base64);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** WebCrypto returns IEEE P1363 (r||s); TikTok expects ASN.1 DER like Node's crypto.sign. */
function p1363ToDer(signature: Uint8Array): Uint8Array {
  const r = signature.slice(0, 32);
  const s = signature.slice(32, 64);
  const integer = (value: Uint8Array): Uint8Array => {
    let start = 0;
    while (start < value.length - 1 && value[start] === 0) start++;
    let body = value.slice(start);
    if (body[0]! & 0x80) body = Uint8Array.from([0, ...body]);
    return Uint8Array.from([0x02, body.length, ...body]);
  };
  const rEncoded = integer(r);
  const sEncoded = integer(s);
  return Uint8Array.from([0x30, rEncoded.length + sEncoded.length, ...rEncoded, ...sEncoded]);
}

export async function ticketGuardHeaders(
  guard: TiktokTicketGuard | undefined,
  path: string,
  now = Date.now(),
): Promise<Record<string, string>> {
  if (!guard?.privateKey || !guard.publicKey || !guard.tsSign || !guard.ticket) return {};
  const timestamp = Math.floor(now / 1000);
  const message = `ticket=${guard.ticket}&path=${path}&timestamp=${timestamp}`;
  try {
    const privateKey = await crypto.subtle.importKey(
      "pkcs8",
      pemToBytes(guard.privateKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    const rawSig = new Uint8Array(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        privateKey,
        new TextEncoder().encode(message),
      ),
    );
    const reqSign = bytesToBase64(p1363ToDer(rawSig));
    const clientData = {
      ts_sign: guard.tsSign,
      req_content: "ticket,path,timestamp",
      req_sign: reqSign,
      timestamp,
    };

    const publicKey = await crypto.subtle.importKey(
      "spki",
      pemToBytes(guard.publicKey),
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["verify"],
    );
    const jwk = (await crypto.subtle.exportKey("jwk", publicKey)) as { x?: string; y?: string };
    const decode = (value: string | undefined) => {
      const binary = atob((value ?? "").replace(/-/g, "+").replace(/_/g, "/"));
      return Uint8Array.from(binary, (char) => char.charCodeAt(0));
    };
    const x = decode(jwk.x);
    const y = decode(jwk.y);
    const point = new Uint8Array(65);
    point[0] = 4;
    point.set(x, 1 + (32 - x.length));
    point.set(y, 33 + (32 - y.length));

    return {
      "tt-ticket-guard-client-data": btoa(JSON.stringify(clientData)),
      "tt-ticket-guard-public-key": bytesToBase64(point),
      "tt-ticket-guard-version": "2",
      "tt-ticket-guard-web-version": "1",
      "tt-ticket-guard-iteration-version": "0",
    };
  } catch {
    return {};
  }
}

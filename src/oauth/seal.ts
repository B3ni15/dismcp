/**
 * Stateless "sealed" values: AES-256-GCM over JSON, with the purpose bound as
 * additional data so a blob of one kind can never be used as another.
 */
export type ServiceId = "discord" | "unifi" | "tiktok" | "instagram";
type ServiceKind = "code" | "access" | "refresh" | "state" | "qr" | "login";
export type Purpose = "client" | ServiceKind | `${ServiceKind}:${ServiceId}`;

/** Binds sealed values to one service. Discord keeps the original names so issued tokens stay valid. */
export function servicePurpose(kind: ServiceKind, service: ServiceId): Purpose {
  return service === "discord" ? kind : `${kind}:${service}`;
}

const IV_BYTES = 12;

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function importKey(key: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", fromBase64(key.trim()), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function seal(key: string, purpose: Purpose, data: object): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(purpose) },
    await importKey(key),
    new TextEncoder().encode(JSON.stringify(data)),
  );
  const output = new Uint8Array(IV_BYTES + encrypted.byteLength);
  output.set(iv);
  output.set(new Uint8Array(encrypted), IV_BYTES);
  return toBase64Url(output);
}

export async function unseal<T>(key: string, purpose: Purpose, blob: string): Promise<T | null> {
  // A bad key is a deployment error, not a bad blob: let it throw.
  const cryptoKey = await importKey(key);
  try {
    const bytes = fromBase64(blob);
    const plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: bytes.subarray(0, IV_BYTES),
        additionalData: new TextEncoder().encode(purpose),
      },
      cryptoKey,
      bytes.subarray(IV_BYTES),
    );
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    return null;
  }
}

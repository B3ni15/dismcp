/**
 * WebCrypto helpers for Discord's Remote Authentication (QR login) protocol.
 *
 * All keys and payloads live only in memory for the duration of a QR session.
 */

const RSA_OAEP_PARAMS = {
  name: "RSA-OAEP",
  hash: "SHA-256",
} as const;

export interface RsaKeyPair {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  /** Standard base64 (not URL-safe) of the DER-encoded SubjectPublicKeyInfo. */
  publicKeySpkiBase64: string;
}

export interface DiscordUserPayload {
  id: string;
  discriminator: string;
  avatar: string;
  username: string;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  return base64ToBytes(padded + "=".repeat((4 - (padded.length % 4)) % 4));
}

export async function generateRsaKeyPair(): Promise<RsaKeyPair> {
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["encrypt", "decrypt"],
  )) as CryptoKeyPair;

  const spki = (await crypto.subtle.exportKey("spki", keyPair.publicKey)) as ArrayBuffer;

  return {
    publicKey: keyPair.publicKey,
    privateKey: keyPair.privateKey,
    publicKeySpkiBase64: bytesToBase64(new Uint8Array(spki)),
  };
}

export async function decryptPayload(privateKey: CryptoKey, encryptedBase64: string): Promise<Uint8Array> {
  const decrypted = await crypto.subtle.decrypt(
    RSA_OAEP_PARAMS,
    privateKey,
    base64ToBytes(encryptedBase64),
  );
  return new Uint8Array(decrypted);
}

export async function decryptPayloadToText(privateKey: CryptoKey, encryptedBase64: string): Promise<string> {
  return new TextDecoder().decode(await decryptPayload(privateKey, encryptedBase64));
}

/** SHA-256 of the decrypted nonce, base64url without padding. */
export async function computeNonceProof(nonce: Uint8Array | string): Promise<string> {
  const data = typeof nonce === "string" ? new TextEncoder().encode(nonce) : nonce;
  const digest = await crypto.subtle.digest("SHA-256", data);
  return bytesToBase64Url(new Uint8Array(digest));
}

/** Parses `id:discriminator:avatar:username` from Discord's encrypted user payload. */
export function parseUserPayload(payload: string): DiscordUserPayload {
  const [id = "", discriminator = "", avatar = "", ...usernameParts] = payload.split(":");
  return {
    id,
    discriminator,
    avatar,
    username: usernameParts.join(":"),
  };
}

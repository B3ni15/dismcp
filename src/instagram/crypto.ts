/**
 * Instagram web password envelope encryption.
 *
 * `#PWD_INSTAGRAM_BROWSER:<version>:<timestamp>:<base64>`, where the decoded payload is:
 *   [0x01][key id][sealed key length LE u16][sealed AES key (80 bytes)][GCM tag (16)][ciphertext]
 * The 32-byte AES-GCM key is sealed to Instagram's Curve25519 public key with libsodium's
 * crypto_box_seal construction (ephemeral X25519 + blake2b-24 nonce). The password is encrypted
 * with AES-256-GCM using a zero 12-byte IV and the timestamp as additional data.
 */
import nacl from "tweetnacl";
import { blake2b } from "blakejs";

export interface EncryptionKey {
  keyId: number;
  publicKey: string;
  version: number;
}

export const PASSWORD_TAG = "#PWD_INSTAGRAM_BROWSER";

/** Parses the `InstagramPasswordEncryption` config embedded in instagram.com's login page. */
export function parseEncryptionKey(html: string): EncryptionKey | null {
  const block = /"InstagramPasswordEncryption"\s*,\s*\[\]\s*,\s*(\{[^}]*\})/.exec(html);
  const source = block?.[1] ?? html;
  const match =
    /"key_id"\s*:\s*"(\d+)"\s*,\s*"public_key"\s*:\s*"([0-9a-fA-F]{64})"\s*,\s*"version"\s*:\s*"(\d+)"/.exec(
      source,
    );
  if (!match?.[1] || !match[2] || !match[3]) return null;
  const keyId = Number.parseInt(match[1], 10);
  const version = Number.parseInt(match[3], 10);
  if (!Number.isInteger(keyId) || keyId < 0 || keyId > 255 || !Number.isInteger(version)) return null;
  return { keyId, publicKey: match[2].toLowerCase(), version };
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes as Uint8Array<ArrayBuffer>;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** libsodium sealed box: ephemeral public key || crypto_box(message, nonce=blake2b(epk||pk, 24)). */
export function sealedBoxSeal(message: Uint8Array, recipientPublicKey: Uint8Array): Uint8Array {
  const ephemeral = nacl.box.keyPair();
  const nonce = blake2b(new Uint8Array([...ephemeral.publicKey, ...recipientPublicKey]), undefined, 24);
  const shared = nacl.box.before(recipientPublicKey, ephemeral.secretKey);
  const sealed = nacl.box.after(message, nonce, shared);
  const output = new Uint8Array(ephemeral.publicKey.length + sealed.length);
  output.set(ephemeral.publicKey, 0);
  output.set(sealed, ephemeral.publicKey.length);
  return output;
}

export function formatPlaintextPassword(password: string, timestamp: string): string {
  return `${PASSWORD_TAG}:0:${timestamp}:${password}`;
}

export async function encryptPassword(
  password: string,
  key: EncryptionKey,
  timestamp: string = Math.floor(Date.now() / 1000).toString(),
): Promise<string> {
  const recipient = hexToBytes(key.publicKey);
  const passwordBytes = new TextEncoder().encode(password);
  const timestampBytes = new TextEncoder().encode(timestamp);

  const aes = (await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ])) as CryptoKey;
  const rawKey = new Uint8Array((await crypto.subtle.exportKey("raw", aes)) as ArrayBuffer);
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv: new Uint8Array(12),
        additionalData: timestampBytes,
        tagLength: 128,
      },
      aes,
      passwordBytes,
    ),
  );
  const tag = encrypted.slice(-16);
  const ciphertext = encrypted.slice(0, -16);

  const sealedKey = sealedBoxSeal(rawKey, recipient);
  if (sealedKey.length !== 80) throw new Error("Unexpected sealed key length.");

  const payload = new Uint8Array(4 + sealedKey.length + 16 + ciphertext.length);
  let offset = 0;
  payload[offset++] = 1;
  payload[offset++] = key.keyId;
  payload[offset++] = sealedKey.length & 0xff;
  payload[offset++] = (sealedKey.length >> 8) & 0xff;
  payload.set(sealedKey, offset);
  offset += sealedKey.length;
  payload.set(tag, offset);
  offset += tag.length;
  payload.set(ciphertext, offset);

  return `${PASSWORD_TAG}:${key.version}:${timestamp}:${bytesToBase64(payload)}`;
}

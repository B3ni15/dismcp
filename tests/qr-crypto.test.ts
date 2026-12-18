import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  base64ToBytes,
  bytesToBase64,
  bytesToBase64Url,
  computeNonceProof,
  decryptPayloadToText,
  generateRsaKeyPair,
  parseUserPayload,
} from "../src/qr/crypto";

describe("QR crypto helpers", () => {
  it("generates an RSA key pair whose public key is valid base64 SPKI", async () => {
    const keys = await generateRsaKeyPair();
    const der = base64ToBytes(keys.publicKeySpkiBase64);
    expect(bytesToBase64(der)).toBe(keys.publicKeySpkiBase64);
    expect(der.length).toBeGreaterThan(200);
    expect(keys.publicKey).toBeDefined();
    expect(keys.privateKey).toBeDefined();
  });

  it("decrypts payloads encrypted with the generated public key", async () => {
    const keys = await generateRsaKeyPair();
    const plaintext = '{"hello":"discord"}';
    const encrypted = await crypto.subtle.encrypt(
      { name: "RSA-OAEP" },
      keys.publicKey,
      new TextEncoder().encode(plaintext),
    );
    const decrypted = await decryptPayloadToText(keys.privateKey, bytesToBase64(new Uint8Array(encrypted)));
    expect(decrypted).toBe(plaintext);
  });

  it("computes the nonce proof as unpadded base64url SHA-256", async () => {
    const nonce = "test-nonce-value";
    const expected = createHash("sha256").update(nonce).digest("base64url");
    expect(await computeNonceProof(nonce)).toBe(expected);

    const expectedForBytes = createHash("sha256").update(new Uint8Array([1, 2, 3])).digest("base64url");
    expect(await computeNonceProof(new Uint8Array([1, 2, 3]))).toBe(expectedForBytes);
  });

  it("encodes bytes as unpadded base64url", () => {
    expect(bytesToBase64Url(new Uint8Array([251, 255, 254]))).toBe("-__-");
  });

  it("parses the encrypted user payload", () => {
    expect(parseUserPayload("852892297661906993:0:05145cc5646fbcba277b6d5ea2030610:dolfies")).toEqual({
      id: "852892297661906993",
      discriminator: "0",
      avatar: "05145cc5646fbcba277b6d5ea2030610",
      username: "dolfies",
    });
  });
});

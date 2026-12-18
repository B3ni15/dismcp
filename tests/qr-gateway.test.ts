import { describe, expect, it } from "vitest";
import {
  asFiniteNumber,
  asNonEmptyString,
  buildHeartbeatPayload,
  buildInitPayload,
  buildNonceProofPayload,
  buildQrUrl,
  parseGatewayMessage,
} from "../src/qr/gateway";

describe("QR gateway helpers", () => {
  it("parses JSON messages with an op field", () => {
    expect(parseGatewayMessage('{"op":"hello","heartbeat_interval":41250}')).toEqual({
      op: "hello",
      heartbeat_interval: 41250,
    });
    expect(parseGatewayMessage("not json")).toBeNull();
    expect(parseGatewayMessage('{"no_op":true}')).toBeNull();
    expect(parseGatewayMessage(123)).toBeNull();
  });

  it("builds protocol payloads", () => {
    expect(JSON.parse(buildInitPayload("PUBKEY"))).toEqual({
      op: "init",
      encoded_public_key: "PUBKEY",
    });
    expect(JSON.parse(buildHeartbeatPayload())).toEqual({ op: "heartbeat" });
    expect(JSON.parse(buildNonceProofPayload("proof123"))).toEqual({
      op: "nonce_proof",
      proof: "proof123",
    });
  });

  it("builds the QR URL from the fingerprint", () => {
    expect(buildQrUrl("UZ0-kOVzXDZTFVV5_QlpURSO2BQHrtkKWHNpIGoDI0k")).toBe(
      "https://discord.com/ra/UZ0-kOVzXDZTFVV5_QlpURSO2BQHrtkKWHNpIGoDI0k",
    );
  });

  it("coerces untrusted gateway fields safely", () => {
    expect(asFiniteNumber(41250, 30000)).toBe(41250);
    expect(asFiniteNumber("nope", 30000)).toBe(30000);
    expect(asFiniteNumber(null, 30000)).toBe(30000);
    expect(asNonEmptyString("abc")).toBe("abc");
    expect(asNonEmptyString("")).toBeNull();
    expect(asNonEmptyString(undefined)).toBeNull();
  });
});

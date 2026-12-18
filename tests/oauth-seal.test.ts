import { describe, expect, it } from "vitest";
import { seal, unseal } from "../src/oauth/seal";

const KEY = btoa("k".repeat(32));
const OTHER_KEY = btoa("o".repeat(32));

describe("sealed blobs", () => {
  it("round-trips an object", async () => {
    const blob = await seal(KEY, "access", { t: "secret-token" });
    expect(blob).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(blob).not.toContain("secret-token");
    expect(await unseal(KEY, "access", blob)).toEqual({ t: "secret-token" });
  });

  it("returns null for wrong purpose, wrong key, tampering and garbage", async () => {
    const blob = await seal(KEY, "code", { a: 1 });
    const flipped = (blob[20] === "A" ? "B" : "A");
    expect(await unseal(KEY, "access", blob)).toBeNull();
    expect(await unseal(OTHER_KEY, "code", blob)).toBeNull();
    expect(await unseal(KEY, "code", blob.slice(0, 20) + flipped + blob.slice(21))).toBeNull();
    expect(await unseal(KEY, "code", "not a blob!")).toBeNull();
    expect(await unseal(KEY, "code", "")).toBeNull();
  });

  it("never produces the same blob twice", async () => {
    expect(await seal(KEY, "client", { a: 1 })).not.toBe(await seal(KEY, "client", { a: 1 }));
  });
});

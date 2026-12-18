import { describe, expect, it } from "vitest";
import { authorizeMcp } from "../src/oauth/mcp-auth";
import { seal } from "../src/oauth/seal";

const KEY = btoa("k".repeat(32));
const METADATA = "https://mcp.test/.well-known/oauth-protected-resource/mcp";

const request = (headers: Record<string, string> = {}, query = "") =>
  new Request(`https://mcp.test/mcp${query}`, { method: "POST", headers });

async function rejected(input: Request, key: string | undefined = KEY): Promise<Response> {
  const result = await authorizeMcp(input, key);
  if (!("response" in result)) throw new Error("expected a rejection");
  return result.response;
}

describe("MCP authorization", () => {
  it("answers 401 with the resource metadata when there is no token", async () => {
    const response = await rejected(request());
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toBe(`Bearer resource_metadata="${METADATA}"`);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(response.headers.get("Access-Control-Expose-Headers")).toContain("WWW-Authenticate");
  });

  it("answers invalid_token for a dmcp_ token it cannot open", async () => {
    for (const bad of ["dmcp_garbage", `dmcp_${await seal(KEY, "code", { t: "x" })}`]) {
      const response = await rejected(request({ Authorization: `Bearer ${bad}` }));
      expect(response.status).toBe(401);
      expect(response.headers.get("WWW-Authenticate")).toContain('error="invalid_token"');
    }
  });

  it("unseals a dmcp_ token into the Discord token", async () => {
    const access = `dmcp_${await seal(KEY, "access", { t: "discord-token" })}`;
    expect(await authorizeMcp(request({ Authorization: `Bearer ${access}` }), KEY)).toEqual({ token: "discord-token" });
  });

  it("passes raw tokens through, even without TOKEN_KEY", async () => {
    expect(await authorizeMcp(request({ "X-Discord-Token": "raw" }), undefined)).toEqual({ token: "raw" });
    expect(await authorizeMcp(request({ Authorization: "Bearer raw" }), KEY)).toEqual({ token: "raw" });
    expect(await authorizeMcp(request({}, "?token=raw"), KEY)).toEqual({ token: "raw" });
    expect((await rejected(request({ Authorization: "Bearer dmcp_x" }), "")).status).toBe(401);
  });
});

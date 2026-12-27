import { describe, expect, it, vi } from "vitest";
import type { AddTool } from "../src/mcp/tools/shared";
import { UnifiClient, validateUnifiKey } from "../src/unifi/client";
import { UNIFI_TOOL_REGISTRARS } from "../src/unifi/tools";

const CONSOLE = "900A6F:123456789";
const NETWORK = `https://api.ui.com/v1/connector/consoles/${CONSOLE}/proxy/network/integration/v1`;

const tools = new Map<string, { inputSchema: any; handler: (args: any, client: UnifiClient) => Promise<any> }>();
const add: AddTool<UnifiClient> = (tool) => {
  if (tools.has(tool.name)) throw new Error(`Duplicate tool: ${tool.name}`);
  tools.set(tool.name, tool);
};
for (const register of UNIFI_TOOL_REGISTRARS) register(add);

async function run(name: string, args: Record<string, unknown>, response = Response.json({ data: [] })) {
  const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => response);
  const tool = tools.get(name)!;
  const result = await tool.handler(
    tool.inputSchema.parse(args),
    new UnifiClient("secret-key", fetchImpl as unknown as typeof fetch),
  );
  return { result, call: fetchImpl.mock.calls[0] };
}

describe("UniFi tools", () => {
  it("registers the documented tools", () => {
    expect(tools.size).toBe(22);
  });

  it.each([
    ["unifi_list_consoles", { page_size: 5 }, "https://api.ui.com/v1/hosts?pageSize=5"],
    ["unifi_get_isp_metrics", { interval: "1h", duration: "7d" }, "https://api.ui.com/v1/isp-metrics/1h?duration=7d"],
    ["unifi_list_sites", { console_id: CONSOLE }, `${NETWORK}/sites`],
    ["unifi_list_wifi", { console_id: CONSOLE, site_id: "s", limit: 50 }, `${NETWORK}/sites/s/wifi/broadcasts?limit=50`],
    ["unifi_get_device_statistics", { console_id: CONSOLE, site_id: "s", id: "d" }, `${NETWORK}/sites/s/devices/d/statistics/latest`],
    ["unifi_get_client", { console_id: CONSOLE, site_id: "../x", id: "c" }, `${NETWORK}/sites/..%2Fx/clients/c`],
  ])("%s calls the right address", async (name, args, url) => {
    const { call } = await run(name, args);
    expect(call![0]).toBe(url);
    expect((call![1].headers as Record<string, string>)["X-API-Key"]).toBe("secret-key");
  });

  it("repeats array parameters", async () => {
    const { call } = await run("unifi_list_cloud_devices", { console_ids: ["a", "b"] });
    expect(new URL(call![0]).searchParams.getAll("hostIds[]")).toEqual(["a", "b"]);
  });

  it("sends the key only to the UniFi API", async () => {
    for (const path of ["https://evil.test/v1/x", "//evil.test/v1/x", "/v2/x", "@evil.test/v1/"]) {
      const { result, call } = await run("unifi_api_request", { method: "GET", path });
      expect(result.ok, path).toBe(false);
      expect(call).toBeUndefined();
    }
  });

  it("keeps the key out of errors", async () => {
    const { result } = await run("unifi_whoami", {}, new Response("bad key secret-key", { status: 401 }));
    expect(result.result.content[0].text).toContain("HTTP 401");
    expect(result.result.content[0].text).not.toContain("secret-key");
  });

  it("validates a key with whoami", async () => {
    const ok = (async () => Response.json({ data: { key: { type: "ORG" } } })) as unknown as typeof fetch;
    const bad = (async () => new Response("", { status: 401 })) as unknown as typeof fetch;
    expect(await validateUnifiKey("k", ok)).toEqual({ ok: true, data: { data: { key: { type: "ORG" } } } });
    expect(await validateUnifiKey("k", bad)).toMatchObject({ ok: false, status: 401 });
  });
});

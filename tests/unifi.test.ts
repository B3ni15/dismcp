import { describe, expect, it, vi } from "vitest";
import type { AddTool } from "../src/mcp/service";
import { UnifiClient, validateUnifiKey } from "../src/unifi/client";
import { UNIFI } from "../src/services";

const CONSOLE = "900A6F:123456789";
const NETWORK = `https://api.ui.com/v1/connector/consoles/${CONSOLE}/proxy/network/integration/v1`;

const tools = new Map<string, { inputSchema: any; handler: (args: any, client: UnifiClient) => Promise<any> }>();
const add: AddTool<UnifiClient> = (tool) => {
  if (tools.has(tool.name)) throw new Error(`Duplicate tool: ${tool.name}`);
  tools.set(tool.name, tool);
};
for (const register of UNIFI.tools) register(add);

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
    expect(tools.size).toBe(91);
  });

  it.each([
    ["unifi_list_consoles", { page_size: 5 }, "https://api.ui.com/v1/hosts?pageSize=5"],
    ["unifi_get_isp_metrics", { interval: "1h", duration: "7d" }, "https://api.ui.com/v1/isp-metrics/1h?duration=7d"],
    ["unifi_query_isp_metrics", { interval: "5m", body: { sites: ["a"] } }, "https://api.ui.com/v1/isp-metrics/5m/query"],
    ["unifi_get_sdwan_config_status", { config_id: "c1" }, "https://api.ui.com/v1/sd-wan-configs/c1/status"],
    ["unifi_list_sites", { console_id: CONSOLE }, `${NETWORK}/sites`],
    ["unifi_list_wifi", { console_id: CONSOLE, site_id: "s", limit: 50 }, `${NETWORK}/sites/s/wifi/broadcasts?limit=50`],
    ["unifi_get_device_statistics", { console_id: CONSOLE, site_id: "s", id: "d" }, `${NETWORK}/sites/s/devices/d/statistics/latest`],
    ["unifi_get_client", { console_id: CONSOLE, site_id: "../x", id: "c" }, `${NETWORK}/sites/..%2Fx/clients/c`],
    ["unifi_list_acl_rules", { console_id: CONSOLE, site_id: "s" }, `${NETWORK}/sites/s/acl-rules`],
    ["unifi_get_firewall_policy", { console_id: CONSOLE, site_id: "s", policy_id: "p1" }, `${NETWORK}/sites/s/firewall/policies/p1`],
    ["unifi_list_hotspot_guests", { console_id: CONSOLE, site_id: "s" }, `${NETWORK}/sites/s/hotspot/guests`],
    ["unifi_get_lag", { console_id: CONSOLE, site_id: "s", lag_id: "l1" }, `${NETWORK}/sites/s/switching/lags/l1`],
    ["unifi_list_vpn_servers", { console_id: CONSOLE, site_id: "s" }, `${NETWORK}/sites/s/vpn/servers`],
    ["unifi_list_dpi_categories", { console_id: CONSOLE }, `${NETWORK}/dpi/categories`],
  ])("%s calls the right address", async (name, args, url) => {
    const { call } = await run(name, args);
    expect(call![0]).toBe(url);
    expect((call![1].headers as Record<string, string>)["X-API-Key"]).toBe("secret-key");
  });

  it("sends write requests with the documented bodies", async () => {
    const adopt = await run("unifi_adopt_device", {
      console_id: CONSOLE,
      site_id: "s",
      mac_address: "00:1A:2B:3C:4D:5E",
    });
    expect(adopt.call![0]).toBe(`${NETWORK}/sites/s/devices`);
    expect(adopt.call![1].method).toBe("POST");
    expect(JSON.parse(adopt.call![1].body as string)).toEqual({
      macAddress: "00:1A:2B:3C:4D:5E",
      ignoreDeviceLimit: false,
    });

    const guest = await run("unifi_authorize_guest", {
      console_id: CONSOLE,
      site_id: "s",
      client_id: "c1",
      time_limit_minutes: 60,
    });
    expect(guest.call![0]).toBe(`${NETWORK}/sites/s/clients/c1/actions`);
    expect(JSON.parse(guest.call![1].body as string)).toEqual({
      action: "AUTHORIZE_GUEST_ACCESS",
      timeLimitMinutes: 60,
    });

    const voucher = await run("unifi_create_vouchers", {
      console_id: CONSOLE,
      site_id: "s",
      name: "Guest",
      time_limit_minutes: 30,
      count: 2,
    });
    expect(voucher.call![0]).toBe(`${NETWORK}/sites/s/hotspot/vouchers`);
    expect(JSON.parse(voucher.call![1].body as string)).toEqual({
      name: "Guest",
      timeLimitMinutes: 30,
      count: 2,
    });

    const restart = await run("unifi_device_action", {
      console_id: CONSOLE,
      site_id: "s",
      device_id: "d1",
    });
    expect(restart.call![0]).toBe(`${NETWORK}/sites/s/devices/d1/actions`);
    expect(JSON.parse(restart.call![1].body as string)).toEqual({ action: "RESTART" });

    const ordering = await run("unifi_set_firewall_policy_ordering", {
      console_id: CONSOLE,
      site_id: "s",
      source_firewall_zone_id: "z1",
      destination_firewall_zone_id: "z2",
      ordered_policy_ids: ["p1", "p2"],
    });
    expect(ordering.call![0]).toBe(
      `${NETWORK}/sites/s/firewall/policies/ordering?sourceFirewallZoneId=z1&destinationFirewallZoneId=z2`,
    );
    expect(JSON.parse(ordering.call![1].body as string)).toEqual({ orderedFirewallPolicyIds: ["p1", "p2"] });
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

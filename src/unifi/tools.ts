import { z } from "zod";
import type { AddTool } from "../mcp/tools/shared";
import { seg } from "../mcp/tools/shared";
import { networkPath, type UnifiClient } from "./client";

type Add = AddTool<UnifiClient>;

const cloudPage = {
  page_size: z.number().int().min(1).optional().describe("Items per page."),
  next_token: z.string().optional().describe("nextToken from the previous page."),
};
const consoleId = z.string().min(1).describe('Console ID: the "id" of an entry from unifi_list_consoles.');
const siteId = z.string().min(1).describe("Site ID from unifi_list_sites (not from unifi_list_cloud_sites).");
const networkPage = {
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(0).max(200).optional().describe("Items per page, 200 at most."),
  filter: z.string().optional().describe("UniFi filter expression, e.g. name.like('AP*')."),
};

export function registerCloudTools(add: Add): void {
  add({
    name: "unifi_whoami",
    description: "Show what the current UniFi API key is and which consoles and applications it can reach.",
    inputSchema: z.object({}),
    handler: (_args, client) => client.request("GET", "/v1/whoami"),
  });
  add({
    name: "unifi_list_consoles",
    description: "List the UniFi consoles (hosts) of the account. Start here: other tools need a console ID.",
    inputSchema: z.object(cloudPage),
    handler: (args, client) =>
      client.request("GET", "/v1/hosts", { query: { pageSize: args.page_size, nextToken: args.next_token } }),
  });
  add({
    name: "unifi_get_console",
    description: "Get the details of one UniFi console.",
    inputSchema: z.object({ console_id: consoleId }),
    handler: (args, client) => client.request("GET", `/v1/hosts/${seg(args.console_id)}`),
  });
  add({
    name: "unifi_list_cloud_sites",
    description: "List all sites across consoles with health statistics, as UniFi Site Manager sees them.",
    inputSchema: z.object(cloudPage),
    handler: (args, client) =>
      client.request("GET", "/v1/sites", { query: { pageSize: args.page_size, nextToken: args.next_token } }),
  });
  add({
    name: "unifi_list_cloud_devices",
    description: "List UniFi devices across all consoles, or only on the given ones.",
    inputSchema: z.object({ console_ids: z.array(z.string().min(1)).optional(), ...cloudPage }),
    handler: (args, client) =>
      client.request("GET", "/v1/devices", {
        query: { "hostIds[]": args.console_ids, pageSize: args.page_size, nextToken: args.next_token },
      }),
  });
  add({
    name: "unifi_get_isp_metrics",
    description: "Get internet metrics (latency, throughput, uptime) for all sites.",
    inputSchema: z.object({
      interval: z.enum(["5m", "1h"]),
      duration: z.enum(["24h", "7d", "30d"]).optional().describe("24h goes with 5m; 7d and 30d go with 1h."),
    }),
    handler: (args, client) =>
      client.request("GET", `/v1/isp-metrics/${args.interval}`, { query: { duration: args.duration } }),
  });
}

/** Read endpoints of the Network API: tool name, path after the site, description. */
const SITE_LISTS = [
  ["unifi_list_devices", "devices", "List adopted devices (gateways, switches, access points) on a site."],
  ["unifi_list_clients", "clients", "List connected clients (wired, wireless, VPN) on a site."],
  ["unifi_list_networks", "networks", "List networks (VLANs) on a site."],
  ["unifi_list_wifi", "wifi/broadcasts", "List WiFi networks (SSIDs) on a site."],
  ["unifi_list_wans", "wans", "List WAN interfaces on a site."],
  ["unifi_list_firewall_zones", "firewall/zones", "List firewall zones on a site."],
  ["unifi_list_firewall_policies", "firewall/policies", "List firewall policies on a site."],
] as const;

const SITE_ITEMS = [
  ["unifi_get_device", "devices", "", "Get the details of one adopted device."],
  ["unifi_get_device_statistics", "devices", "/statistics/latest", "Get the latest statistics (CPU, memory, uptime, uplink) of one device."],
  ["unifi_get_client", "clients", "", "Get the details of one connected client."],
  ["unifi_get_network", "networks", "", "Get the details of one network (VLAN)."],
  ["unifi_get_wifi", "wifi/broadcasts", "", "Get the details of one WiFi network (SSID)."],
] as const;

export function registerNetworkTools(add: Add): void {
  add({
    name: "unifi_get_network_info",
    description: "Get the UniFi Network application version of a console.",
    inputSchema: z.object({ console_id: consoleId }),
    handler: (args, client) => client.request("GET", `${networkPath(args.console_id)}/info`),
  });
  add({
    name: "unifi_list_sites",
    description: "List the sites of one console. The other network tools need a site ID from here.",
    inputSchema: z.object({ console_id: consoleId, ...networkPage }),
    handler: ({ console_id, ...query }, client) =>
      client.request("GET", `${networkPath(console_id)}/sites`, { query }),
  });
  add({
    name: "unifi_list_pending_devices",
    description: "List devices waiting for adoption on one console.",
    inputSchema: z.object({ console_id: consoleId, ...networkPage }),
    handler: ({ console_id, ...query }, client) =>
      client.request("GET", `${networkPath(console_id)}/pending-devices`, { query }),
  });

  for (const [name, path, description] of SITE_LISTS) {
    add({
      name,
      description,
      inputSchema: z.object({ console_id: consoleId, site_id: siteId, ...networkPage }),
      handler: ({ console_id, site_id, ...query }, client) =>
        client.request("GET", `${networkPath(console_id)}/sites/${seg(site_id)}/${path}`, { query }),
    });
  }
  for (const [name, path, suffix, description] of SITE_ITEMS) {
    add({
      name,
      description,
      inputSchema: z.object({
        console_id: consoleId,
        site_id: siteId,
        id: z.string().min(1).describe("ID of the item, from the matching list tool."),
      }),
      handler: (args, client) =>
        client.request(
          "GET",
          `${networkPath(args.console_id)}/sites/${seg(args.site_id)}/${path}/${seg(args.id)}${suffix}`,
        ),
    });
  }
}

export function registerRawTool(add: Add): void {
  add({
    name: "unifi_api_request",
    description:
      "Call any other UniFi API endpoint, including writes such as restarting a device or changing a network. " +
      "The path is relative to https://api.ui.com. For the Network API of a console use " +
      "/v1/connector/consoles/{console_id}/proxy/network/integration/v1/... " +
      "Writes change a real network: confirm with the user before any method other than GET.",
    inputSchema: z.object({
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
      path: z.string().min(1).describe('Path starting with "/v1/".'),
      query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      body: z.unknown().optional().describe("JSON request body."),
    }),
    handler: (args, client) => client.request(args.method, args.path, { query: args.query, body: args.body }),
  });
}

export const UNIFI_TOOL_REGISTRARS = [registerCloudTools, registerNetworkTools, registerRawTool] as const;

export const UNIFI_INSTRUCTIONS = `This server is a stateless proxy to the official UniFi API (api.ui.com). It acts with the UniFi API key the user signed in with.

HOW TO USE
- Call unifi_list_consoles first. Then unifi_list_sites with a console_id gives the site_id that the device, client, network, WiFi and firewall tools need.
- Every tool returns UniFi's raw JSON. Network lists use offset and limit; cloud lists use page_size and next_token.
- For anything without its own tool, use unifi_api_request.
- Writes change a real network and can cut it off. Confirm them with the user first.

ERRORS
- HTTP 401: the key is invalid or expired. Tell the user to sign in again in their MCP client.
- HTTP 403: the key does not cover that console or application.
- Network tools need console firmware 5.0.3 or newer and an online console.`;

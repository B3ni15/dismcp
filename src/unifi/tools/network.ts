import { z } from "zod";
import { networkPath } from "../client";
import { consoleId, seg, type AddTool } from "./shared";

const siteId = z.string().min(1).describe("Site ID from unifi_list_sites (not from unifi_list_cloud_sites).");
const networkPage = {
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(0).max(200).optional().describe("Items per page, 200 at most."),
  filter: z.string().optional().describe("UniFi filter expression, e.g. name.like('AP*')."),
};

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

export function registerNetworkTools(add: AddTool): void {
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

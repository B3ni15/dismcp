import { z } from "zod";
import { networkPath } from "../client";
import { consoleId, genericBody, networkPage, seg, siteId, sitePath, type AddTool } from "./shared";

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
        client.request("GET", `${sitePath(console_id, site_id)}/${path}`, { query }),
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
          `${sitePath(args.console_id, args.site_id)}/${path}/${seg(args.id)}${suffix}`,
        ),
    });
  }

  add({
    name: "unifi_adopt_device",
    description: "Adopt a pending UniFi device into a site. Confirm with the user first.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      mac_address: z.string().min(1).describe("MAC address of the pending device."),
      ignore_device_limit: z.boolean().optional().describe("Adopt even if the device limit is reached; default false."),
    }),
    handler: (args, client) =>
      client.request("POST", `${sitePath(args.console_id, args.site_id)}/devices`, {
        body: { macAddress: args.mac_address, ignoreDeviceLimit: args.ignore_device_limit ?? false },
      }),
  });
  add({
    name: "unifi_remove_device",
    description: "Remove (unadopt) a device from a site. An online device is reset to factory defaults. Confirm with the user first.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      device_id: z.string().min(1).describe("Device ID from unifi_list_devices."),
    }),
    handler: (args, client) =>
      client.request("DELETE", `${sitePath(args.console_id, args.site_id)}/devices/${seg(args.device_id)}`),
  });
  add({
    name: "unifi_device_action",
    description: "Run an action on an adopted device (currently RESTART). This interrupts a real device: confirm with the user first.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      device_id: z.string().min(1).describe("Device ID from unifi_list_devices."),
      action: z.literal("RESTART").optional().describe("Action to run; default RESTART."),
    }),
    handler: (args, client) =>
      client.request("POST", `${sitePath(args.console_id, args.site_id)}/devices/${seg(args.device_id)}/actions`, {
        body: { action: args.action ?? "RESTART" },
      }),
  });
  add({
    name: "unifi_port_action",
    description: "Run an action on a switch port (currently POWER_CYCLE for PoE). This can disconnect a device: confirm with the user first.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      device_id: z.string().min(1).describe("Switch device ID."),
      port_index: z.number().int().min(0).describe("Port index (idx) from the device's interfaces.ports."),
      action: z.literal("POWER_CYCLE").optional().describe("Port action; default POWER_CYCLE."),
    }),
    handler: (args, client) =>
      client.request(
        "POST",
        `${sitePath(args.console_id, args.site_id)}/devices/${seg(args.device_id)}/interfaces/ports/${args.port_index}/actions`,
        { body: { action: args.action ?? "POWER_CYCLE" } },
      ),
  });

  add({
    name: "unifi_authorize_guest",
    description: "Authorize a guest client's network access, optionally with time and bandwidth limits. Confirm with the user first.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      client_id: z.string().min(1).describe("Client ID from unifi_list_clients."),
      time_limit_minutes: z.number().int().min(1).max(1_000_000).optional(),
      data_usage_limit_mbytes: z.number().int().min(1).max(1_048_576).optional(),
      rx_rate_limit_kbps: z.number().int().min(2).max(100_000).optional(),
      tx_rate_limit_kbps: z.number().int().min(2).max(100_000).optional(),
    }),
    handler: (args, client) =>
      client.request("POST", `${sitePath(args.console_id, args.site_id)}/clients/${seg(args.client_id)}/actions`, {
        body: {
          action: "AUTHORIZE_GUEST_ACCESS",
          ...(args.time_limit_minutes !== undefined ? { timeLimitMinutes: args.time_limit_minutes } : {}),
          ...(args.data_usage_limit_mbytes !== undefined
            ? { dataUsageLimitMBytes: args.data_usage_limit_mbytes }
            : {}),
          ...(args.rx_rate_limit_kbps !== undefined ? { rxRateLimitKbps: args.rx_rate_limit_kbps } : {}),
          ...(args.tx_rate_limit_kbps !== undefined ? { txRateLimitKbps: args.tx_rate_limit_kbps } : {}),
        },
      }),
  });
  add({
    name: "unifi_unauthorize_guest",
    description: "End a guest client's network access and disconnect it. Confirm with the user first.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      client_id: z.string().min(1).describe("Client ID from unifi_list_clients."),
    }),
    handler: (args, client) =>
      client.request("POST", `${sitePath(args.console_id, args.site_id)}/clients/${seg(args.client_id)}/actions`, {
        body: { action: "UNAUTHORIZE_GUEST_ACCESS" },
      }),
  });

  add({
    name: "unifi_create_network",
    description: "Create a network (VLAN) on a site. This changes real network config: confirm with the user first, and read unifi_list_networks first for the shape.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      body: genericBody("Network JSON: name, vlanId, management (GATEWAY/SWITCH/UNMANAGED), enabled and optional DHCP fields."),
    }),
    handler: (args, client) =>
      client.request("POST", `${sitePath(args.console_id, args.site_id)}/networks`, { body: args.body }),
  });
  add({
    name: "unifi_update_network",
    description: "Update a network (VLAN). This changes real network config: confirm with the user first. Send the complete network object.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      network_id: z.string().min(1).describe("Network ID from unifi_list_networks."),
      body: genericBody("Full updated network JSON, same shape as returned by unifi_get_network."),
    }),
    handler: (args, client) =>
      client.request(
        "PUT",
        `${sitePath(args.console_id, args.site_id)}/networks/${seg(args.network_id)}`,
        { body: args.body },
      ),
  });
  add({
    name: "unifi_delete_network",
    description: "Delete a network (VLAN). Destructive: confirm with the user first.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      network_id: z.string().min(1).describe("Network ID from unifi_list_networks."),
    }),
    handler: (args, client) =>
      client.request("DELETE", `${sitePath(args.console_id, args.site_id)}/networks/${seg(args.network_id)}`),
  });
  add({
    name: "unifi_get_network_references",
    description: "List the resources (WiFi, firewall policies, clients...) that reference a network.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      network_id: z.string().min(1).describe("Network ID from unifi_list_networks."),
    }),
    handler: (args, client) =>
      client.request(
        "GET",
        `${sitePath(args.console_id, args.site_id)}/networks/${seg(args.network_id)}/references`,
      ),
  });

  add({
    name: "unifi_create_wifi",
    description: "Create a WiFi network (SSID). This changes real WiFi config: confirm with the user first, and check unifi_list_wifi first for the shape.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      body: genericBody("WiFi broadcast JSON as documented by UniFi (name, enabled, network, security, etc.)."),
    }),
    handler: (args, client) =>
      client.request("POST", `${sitePath(args.console_id, args.site_id)}/wifi/broadcasts`, { body: args.body }),
  });
  add({
    name: "unifi_update_wifi",
    description: "Update a WiFi network (SSID). This changes real WiFi config: confirm with the user first. Send the complete WiFi object.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      wifi_id: z.string().min(1).describe("WiFi broadcast ID from unifi_list_wifi."),
      body: genericBody("Full updated WiFi JSON, same shape as returned by unifi_get_wifi."),
    }),
    handler: (args, client) =>
      client.request(
        "PUT",
        `${sitePath(args.console_id, args.site_id)}/wifi/broadcasts/${seg(args.wifi_id)}`,
        { body: args.body },
      ),
  });
  add({
    name: "unifi_delete_wifi",
    description: "Delete a WiFi network (SSID). Destructive: confirm with the user first.",
    inputSchema: z.object({
      console_id: consoleId,
      site_id: siteId,
      wifi_id: z.string().min(1).describe("WiFi broadcast ID from unifi_list_wifi."),
    }),
    handler: (args, client) =>
      client.request("DELETE", `${sitePath(args.console_id, args.site_id)}/wifi/broadcasts/${seg(args.wifi_id)}`),
  });
}

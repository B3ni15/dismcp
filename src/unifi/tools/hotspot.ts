import { z } from "zod";
import { networkPath } from "../client";
import { consoleId, networkPage, seg, siteId, sitePath, type AddTool } from "./shared";

export function registerHotspotTools(add: AddTool): void {
  const siteTool = { console_id: consoleId, site_id: siteId };

  /* ---------- Hotspot guests ---------- */
  add({
    name: "unifi_list_hotspot_guests",
    description: "List hotspot guests on a site.",
    inputSchema: z.object({ ...siteTool, ...networkPage }),
    handler: ({ console_id, site_id, ...query }, client) =>
      client.request("GET", `${sitePath(console_id, site_id)}/hotspot/guests`, { query }),
  });
  add({
    name: "unifi_get_hotspot_guest",
    description: "Get one hotspot guest's details.",
    inputSchema: z.object({ ...siteTool, guest_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("GET", `${sitePath(args.console_id, args.site_id)}/hotspot/guests/${seg(args.guest_id)}`),
  });
  add({
    name: "unifi_unauthorize_guest_by_id",
    description: "End one hotspot guest's network access. Confirm with the user first.",
    inputSchema: z.object({ ...siteTool, guest_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("DELETE", `${sitePath(args.console_id, args.site_id)}/hotspot/guests/${seg(args.guest_id)}`),
  });
  add({
    name: "unifi_unauthorize_guests_by_filter",
    description: "End hotspot guest access for every guest matching a UniFi filter. Confirm with the user first.",
    inputSchema: z.object({ ...siteTool, filter: z.string().min(1).describe("UniFi filter expression selecting guests.") }),
    handler: (args, client) =>
      client.request("DELETE", `${sitePath(args.console_id, args.site_id)}/hotspot/guests`, {
        query: { filter: args.filter },
      }),
  });
  add({
    name: "unifi_issue_guest_wifi_password",
    description: "Issue a personal WiFi password for a hotspot guest. Confirm with the user first.",
    inputSchema: z.object({ ...siteTool, guest_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request(
        "POST",
        `${sitePath(args.console_id, args.site_id)}/hotspot/guests/${seg(args.guest_id)}/personal-wifi-password`,
      ),
  });
  add({
    name: "unifi_revoke_guest_wifi_password",
    description: "Revoke a hotspot guest's personal WiFi password. Confirm with the user first.",
    inputSchema: z.object({ ...siteTool, guest_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request(
        "DELETE",
        `${sitePath(args.console_id, args.site_id)}/hotspot/guests/${seg(args.guest_id)}/personal-wifi-password`,
      ),
  });

  /* ---------- Hotspot vouchers ---------- */
  add({
    name: "unifi_list_vouchers",
    description: "List hotspot vouchers on a site.",
    inputSchema: z.object({ ...siteTool, ...networkPage }),
    handler: ({ console_id, site_id, ...query }, client) =>
      client.request("GET", `${sitePath(console_id, site_id)}/hotspot/vouchers`, { query }),
  });
  add({
    name: "unifi_get_voucher",
    description: "Get one hotspot voucher's details.",
    inputSchema: z.object({ ...siteTool, voucher_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("GET", `${sitePath(args.console_id, args.site_id)}/hotspot/vouchers/${seg(args.voucher_id)}`),
  });
  add({
    name: "unifi_create_vouchers",
    description: "Generate hotspot vouchers. This creates real guest access codes: confirm with the user first.",
    inputSchema: z.object({
      ...siteTool,
      name: z.string().min(1).describe("Voucher note."),
      time_limit_minutes: z.number().int().min(1).max(1_000_000).describe("Access duration from first use."),
      count: z.number().int().min(1).max(1000).optional().describe("How many vouchers to generate; default 1."),
      authorized_guest_limit: z.number().int().min(1).optional(),
      data_usage_limit_mbytes: z.number().int().min(1).max(1_048_576).optional(),
      rx_rate_limit_kbps: z.number().int().min(2).max(100_000).optional(),
      tx_rate_limit_kbps: z.number().int().min(2).max(100_000).optional(),
    }),
    handler: (args, client) =>
      client.request("POST", `${sitePath(args.console_id, args.site_id)}/hotspot/vouchers`, {
        body: {
          name: args.name,
          timeLimitMinutes: args.time_limit_minutes,
          ...(args.count !== undefined ? { count: args.count } : {}),
          ...(args.authorized_guest_limit !== undefined ? { authorizedGuestLimit: args.authorized_guest_limit } : {}),
          ...(args.data_usage_limit_mbytes !== undefined
            ? { dataUsageLimitMBytes: args.data_usage_limit_mbytes }
            : {}),
          ...(args.rx_rate_limit_kbps !== undefined ? { rxRateLimitKbps: args.rx_rate_limit_kbps } : {}),
          ...(args.tx_rate_limit_kbps !== undefined ? { txRateLimitKbps: args.tx_rate_limit_kbps } : {}),
        },
      }),
  });
  add({
    name: "unifi_delete_voucher",
    description: "Delete one hotspot voucher. Destructive: confirm with the user first.",
    inputSchema: z.object({ ...siteTool, voucher_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("DELETE", `${sitePath(args.console_id, args.site_id)}/hotspot/vouchers/${seg(args.voucher_id)}`),
  });
  add({
    name: "unifi_delete_vouchers_by_filter",
    description: "Delete hotspot vouchers matching a UniFi filter. Destructive: confirm with the user first.",
    inputSchema: z.object({ ...siteTool, filter: z.string().min(1).describe("UniFi filter expression selecting vouchers.") }),
    handler: (args, client) =>
      client.request("DELETE", `${sitePath(args.console_id, args.site_id)}/hotspot/vouchers`, {
        query: { filter: args.filter },
      }),
  });

  /* ---------- Switching ---------- */
  const switchList = (name: string, path: string, description: string) =>
    add({
      name,
      description,
      inputSchema: z.object({ ...siteTool, ...networkPage }),
      handler: ({ console_id, site_id, ...query }, client) =>
        client.request("GET", `${sitePath(console_id, site_id)}/${path}`, { query }),
    });
  const switchItem = (name: string, path: string, idName: string, description: string) =>
    add({
      name,
      description,
      inputSchema: z.object({ ...siteTool, [idName]: z.string().min(1) }),
      handler: (args: Record<string, any>, client) =>
        client.request(
          "GET",
          `${sitePath(args.console_id, args.site_id)}/${path}/${seg(args[idName])}`,
        ),
    });
  switchList("unifi_list_lags", "switching/lags", "List link aggregation groups (LAGs) on a site.");
  switchItem("unifi_get_lag", "switching/lags", "lag_id", "Get one LAG's details.");
  switchList("unifi_list_mclag_domains", "switching/mc-lag-domains", "List MC-LAG domains on a site.");
  switchItem("unifi_get_mclag_domain", "switching/mc-lag-domains", "domain_id", "Get one MC-LAG domain's details.");
  switchList("unifi_list_switch_stacks", "switching/switch-stacks", "List switch stacks on a site.");
  switchItem("unifi_get_switch_stack", "switching/switch-stacks", "stack_id", "Get one switch stack's details.");

  /* ---------- Supporting resources ---------- */
  const consoleList = (name: string, path: string, description: string) =>
    add({
      name,
      description,
      inputSchema: z.object({ console_id: consoleId, ...networkPage }),
      handler: ({ console_id, ...query }, client) =>
        client.request("GET", `${networkPath(console_id)}/${path}`, { query }),
    });
  consoleList("unifi_list_countries", "countries", "List country definitions known to the console.");
  consoleList("unifi_list_dpi_applications", "dpi/applications", "List DPI application definitions.");
  consoleList("unifi_list_dpi_categories", "dpi/categories", "List DPI application categories.");

  const supportingList = (name: string, path: string, description: string) =>
    add({
      name,
      description,
      inputSchema: z.object({ ...siteTool, ...networkPage }),
      handler: ({ console_id, site_id, ...query }, client) =>
        client.request("GET", `${sitePath(console_id, site_id)}/${path}`, { query }),
    });
  supportingList("unifi_list_device_tags", "device-tags", "List device tags on a site.");
  supportingList("unifi_list_radius_profiles", "radius/profiles", "List RADIUS profiles on a site.");
  supportingList("unifi_list_vpn_servers", "vpn/servers", "List VPN servers on a site.");
  supportingList(
    "unifi_list_vpn_site_to_site_tunnels",
    "vpn/site-to-site-tunnels",
    "List site-to-site VPN tunnels on a site.",
  );
}

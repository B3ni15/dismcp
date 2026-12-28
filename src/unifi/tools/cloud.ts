import { z } from "zod";
import { consoleId, genericBody, seg, type AddTool } from "./shared";

const cloudPage = {
  page_size: z.number().int().min(1).optional().describe("Items per page."),
  next_token: z.string().optional().describe("nextToken from the previous page."),
};

export function registerCloudTools(add: AddTool): void {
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
  add({
    name: "unifi_query_isp_metrics",
    description: "Query internet metrics for specific sites or time ranges using the Site Manager query API.",
    inputSchema: z.object({
      interval: z.enum(["5m", "1h"]),
      body: genericBody("Query body as documented by UniFi, e.g. sites, duration or time range filters."),
    }),
    handler: (args, client) =>
      client.request("POST", `/v1/isp-metrics/${args.interval}/query`, { body: args.body }),
  });
  add({
    name: "unifi_list_sdwan_configs",
    description: "List SD-WAN configurations of the account.",
    inputSchema: z.object(cloudPage),
    handler: (args, client) =>
      client.request("GET", "/v1/sd-wan-configs", {
        query: { pageSize: args.page_size, nextToken: args.next_token },
      }),
  });
  add({
    name: "unifi_get_sdwan_config",
    description: "Get one SD-WAN configuration by ID.",
    inputSchema: z.object({ config_id: z.string().min(1) }),
    handler: (args, client) => client.request("GET", `/v1/sd-wan-configs/${seg(args.config_id)}`),
  });
  add({
    name: "unifi_get_sdwan_config_status",
    description: "Get the deployment status of one SD-WAN configuration.",
    inputSchema: z.object({ config_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("GET", `/v1/sd-wan-configs/${seg(args.config_id)}/status`),
  });
}

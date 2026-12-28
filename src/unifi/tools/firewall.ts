import { z } from "zod";
import { consoleId, genericBody, networkPage, seg, siteId, sitePath, type AddTool } from "./shared";

export function registerFirewallTools(add: AddTool): void {
  const siteTool = {
    console_id: consoleId,
    site_id: siteId,
  };

  /* ---------- Firewall policies ---------- */
  add({
    name: "unifi_get_firewall_policy",
    description: "Get one firewall policy by ID.",
    inputSchema: z.object({ ...siteTool, policy_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("GET", `${sitePath(args.console_id, args.site_id)}/firewall/policies/${seg(args.policy_id)}`),
  });
  add({
    name: "unifi_create_firewall_policy",
    description: "Create a firewall policy. This changes real firewall rules: confirm with the user first. Use the same JSON shape as unifi_get_firewall_policy returns.",
    inputSchema: z.object({ ...siteTool, body: genericBody("Firewall policy JSON.") }),
    handler: (args, client) =>
      client.request("POST", `${sitePath(args.console_id, args.site_id)}/firewall/policies`, { body: args.body }),
  });
  add({
    name: "unifi_update_firewall_policy",
    description: "Replace a firewall policy (PUT). This changes real firewall rules: confirm with the user first.",
    inputSchema: z.object({
      ...siteTool,
      policy_id: z.string().min(1),
      body: genericBody("Complete firewall policy JSON."),
    }),
    handler: (args, client) =>
      client.request(
        "PUT",
        `${sitePath(args.console_id, args.site_id)}/firewall/policies/${seg(args.policy_id)}`,
        { body: args.body },
      ),
  });
  add({
    name: "unifi_patch_firewall_policy",
    description: "Partially update a firewall policy (PATCH). This changes real firewall rules: confirm with the user first.",
    inputSchema: z.object({
      ...siteTool,
      policy_id: z.string().min(1),
      body: genericBody("Fields of the firewall policy to change."),
    }),
    handler: (args, client) =>
      client.request(
        "PATCH",
        `${sitePath(args.console_id, args.site_id)}/firewall/policies/${seg(args.policy_id)}`,
        { body: args.body },
      ),
  });
  add({
    name: "unifi_delete_firewall_policy",
    description: "Delete a user-defined firewall policy. Destructive: confirm with the user first.",
    inputSchema: z.object({ ...siteTool, policy_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("DELETE", `${sitePath(args.console_id, args.site_id)}/firewall/policies/${seg(args.policy_id)}`),
  });
  add({
    name: "unifi_get_firewall_policy_ordering",
    description: "Get the ordering of user-defined firewall policies between two zones.",
    inputSchema: z.object({
      ...siteTool,
      source_firewall_zone_id: z.string().min(1).describe("Source zone ID."),
      destination_firewall_zone_id: z.string().min(1).describe("Destination zone ID."),
    }),
    handler: (args, client) =>
      client.request("GET", `${sitePath(args.console_id, args.site_id)}/firewall/policies/ordering`, {
        query: {
          sourceFirewallZoneId: args.source_firewall_zone_id,
          destinationFirewallZoneId: args.destination_firewall_zone_id,
        },
      }),
  });
  add({
    name: "unifi_set_firewall_policy_ordering",
    description: "Reorder user-defined firewall policies between two zones. This changes real firewall rule order: confirm with the user first.",
    inputSchema: z.object({
      ...siteTool,
      source_firewall_zone_id: z.string().min(1),
      destination_firewall_zone_id: z.string().min(1),
      ordered_policy_ids: z.array(z.string().min(1)).describe("Policy IDs in the desired order."),
    }),
    handler: (args, client) =>
      client.request("PUT", `${sitePath(args.console_id, args.site_id)}/firewall/policies/ordering`, {
        query: {
          sourceFirewallZoneId: args.source_firewall_zone_id,
          destinationFirewallZoneId: args.destination_firewall_zone_id,
        },
        body: { orderedFirewallPolicyIds: args.ordered_policy_ids },
      }),
  });

  /* ---------- Firewall zones ---------- */
  add({
    name: "unifi_get_firewall_zone",
    description: "Get one firewall zone by ID.",
    inputSchema: z.object({ ...siteTool, zone_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("GET", `${sitePath(args.console_id, args.site_id)}/firewall/zones/${seg(args.zone_id)}`),
  });
  add({
    name: "unifi_create_firewall_zone",
    description: "Create a custom firewall zone. This changes real firewall rules: confirm with the user first.",
    inputSchema: z.object({
      ...siteTool,
      name: z.string().min(1).describe("Zone name."),
      network_ids: z.array(z.string().min(1)).describe("Network IDs assigned to the zone."),
    }),
    handler: (args, client) =>
      client.request("POST", `${sitePath(args.console_id, args.site_id)}/firewall/zones`, {
        body: { name: args.name, networkIds: args.network_ids },
      }),
  });
  add({
    name: "unifi_update_firewall_zone",
    description: "Update a firewall zone. This changes real firewall rules: confirm with the user first.",
    inputSchema: z.object({
      ...siteTool,
      zone_id: z.string().min(1),
      body: genericBody("Firewall zone JSON: name and networkIds."),
    }),
    handler: (args, client) =>
      client.request(
        "PUT",
        `${sitePath(args.console_id, args.site_id)}/firewall/zones/${seg(args.zone_id)}`,
        { body: args.body },
      ),
  });
  add({
    name: "unifi_delete_firewall_zone",
    description: "Delete a custom firewall zone. Destructive: confirm with the user first.",
    inputSchema: z.object({ ...siteTool, zone_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("DELETE", `${sitePath(args.console_id, args.site_id)}/firewall/zones/${seg(args.zone_id)}`),
  });

  /* ---------- ACL rules ---------- */
  add({
    name: "unifi_list_acl_rules",
    description: "List ACL rules on a site.",
    inputSchema: z.object({ ...siteTool, ...networkPage }),
    handler: ({ console_id, site_id, ...query }, client) =>
      client.request("GET", `${sitePath(console_id, site_id)}/acl-rules`, { query }),
  });
  add({
    name: "unifi_get_acl_rule",
    description: "Get one ACL rule by ID.",
    inputSchema: z.object({ ...siteTool, rule_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("GET", `${sitePath(args.console_id, args.site_id)}/acl-rules/${seg(args.rule_id)}`),
  });
  add({
    name: "unifi_create_acl_rule",
    description: "Create an ACL rule. This changes real switch access control: confirm with the user first.",
    inputSchema: z.object({ ...siteTool, body: genericBody("ACL rule JSON (name, action, type, enabled and filters).") }),
    handler: (args, client) =>
      client.request("POST", `${sitePath(args.console_id, args.site_id)}/acl-rules`, { body: args.body }),
  });
  add({
    name: "unifi_update_acl_rule",
    description: "Update an ACL rule. This changes real switch access control: confirm with the user first.",
    inputSchema: z.object({
      ...siteTool,
      rule_id: z.string().min(1),
      body: genericBody("Complete ACL rule JSON."),
    }),
    handler: (args, client) =>
      client.request("PUT", `${sitePath(args.console_id, args.site_id)}/acl-rules/${seg(args.rule_id)}`, {
        body: args.body,
      }),
  });
  add({
    name: "unifi_delete_acl_rule",
    description: "Delete a user-defined ACL rule. Destructive: confirm with the user first.",
    inputSchema: z.object({ ...siteTool, rule_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("DELETE", `${sitePath(args.console_id, args.site_id)}/acl-rules/${seg(args.rule_id)}`),
  });
  add({
    name: "unifi_get_acl_rule_ordering",
    description: "Get the ordering of user-defined ACL rules.",
    inputSchema: z.object(siteTool),
    handler: (args, client) =>
      client.request("GET", `${sitePath(args.console_id, args.site_id)}/acl-rules/ordering`),
  });
  add({
    name: "unifi_set_acl_rule_ordering",
    description: "Reorder user-defined ACL rules. This changes real switch access control: confirm with the user first.",
    inputSchema: z.object({
      ...siteTool,
      ordered_rule_ids: z.array(z.string().min(1)).describe("ACL rule IDs in the desired order."),
    }),
    handler: (args, client) =>
      client.request("PUT", `${sitePath(args.console_id, args.site_id)}/acl-rules/ordering`, {
        body: { orderedAclRuleIds: args.ordered_rule_ids },
      }),
  });

  /* ---------- DNS policies ---------- */
  add({
    name: "unifi_list_dns_policies",
    description: "List DNS policies on a site.",
    inputSchema: z.object({ ...siteTool, ...networkPage }),
    handler: ({ console_id, site_id, ...query }, client) =>
      client.request("GET", `${sitePath(console_id, site_id)}/dns/policies`, { query }),
  });
  add({
    name: "unifi_get_dns_policy",
    description: "Get one DNS policy by ID.",
    inputSchema: z.object({ ...siteTool, policy_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("GET", `${sitePath(args.console_id, args.site_id)}/dns/policies/${seg(args.policy_id)}`),
  });
  add({
    name: "unifi_create_dns_policy",
    description: "Create a DNS policy. This changes real DNS answers: confirm with the user first.",
    inputSchema: z.object({ ...siteTool, body: genericBody("DNS policy JSON (type, domain, enabled and record fields).") }),
    handler: (args, client) =>
      client.request("POST", `${sitePath(args.console_id, args.site_id)}/dns/policies`, { body: args.body }),
  });
  add({
    name: "unifi_update_dns_policy",
    description: "Update a DNS policy. This changes real DNS answers: confirm with the user first.",
    inputSchema: z.object({
      ...siteTool,
      policy_id: z.string().min(1),
      body: genericBody("Complete DNS policy JSON."),
    }),
    handler: (args, client) =>
      client.request("PUT", `${sitePath(args.console_id, args.site_id)}/dns/policies/${seg(args.policy_id)}`, {
        body: args.body,
      }),
  });
  add({
    name: "unifi_delete_dns_policy",
    description: "Delete a DNS policy. Destructive: confirm with the user first.",
    inputSchema: z.object({ ...siteTool, policy_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request("DELETE", `${sitePath(args.console_id, args.site_id)}/dns/policies/${seg(args.policy_id)}`),
  });

  /* ---------- Traffic matching lists ---------- */
  add({
    name: "unifi_list_traffic_matching_lists",
    description: "List traffic matching lists on a site.",
    inputSchema: z.object({ ...siteTool, ...networkPage }),
    handler: ({ console_id, site_id, ...query }, client) =>
      client.request("GET", `${sitePath(console_id, site_id)}/traffic-matching-lists`, { query }),
  });
  add({
    name: "unifi_get_traffic_matching_list",
    description: "Get one traffic matching list by ID.",
    inputSchema: z.object({ ...siteTool, list_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request(
        "GET",
        `${sitePath(args.console_id, args.site_id)}/traffic-matching-lists/${seg(args.list_id)}`,
      ),
  });
  add({
    name: "unifi_create_traffic_matching_list",
    description: "Create a traffic matching list. This changes real firewall matching: confirm with the user first.",
    inputSchema: z.object({ ...siteTool, body: genericBody("Traffic matching list JSON: name, type and items.") }),
    handler: (args, client) =>
      client.request("POST", `${sitePath(args.console_id, args.site_id)}/traffic-matching-lists`, {
        body: args.body,
      }),
  });
  add({
    name: "unifi_update_traffic_matching_list",
    description: "Update a traffic matching list. This changes real firewall matching: confirm with the user first.",
    inputSchema: z.object({
      ...siteTool,
      list_id: z.string().min(1),
      body: genericBody("Complete traffic matching list JSON."),
    }),
    handler: (args, client) =>
      client.request(
        "PUT",
        `${sitePath(args.console_id, args.site_id)}/traffic-matching-lists/${seg(args.list_id)}`,
        { body: args.body },
      ),
  });
  add({
    name: "unifi_delete_traffic_matching_list",
    description: "Delete a traffic matching list. Destructive: confirm with the user first.",
    inputSchema: z.object({ ...siteTool, list_id: z.string().min(1) }),
    handler: (args, client) =>
      client.request(
        "DELETE",
        `${sitePath(args.console_id, args.site_id)}/traffic-matching-lists/${seg(args.list_id)}`,
      ),
  });
}

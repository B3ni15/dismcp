import { z } from "zod";
import { seg, snowflake, type AddTool } from "./shared";

export function registerGuildTools(add: AddTool): void {
  add({
    name: "discord_get_guild",
    description: "Get a guild by ID, optionally with approximate counts (GET /guilds/{guild_id}). Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild (server) ID."),
      with_counts: z.boolean().optional().describe("Include approximate member counts."),
    }),
    handler: (args, client) =>
      client.request("GET", `/guilds/${seg(args.guild_id)}`, {
        query: { with_counts: args.with_counts },
      }),
  });

  add({
    name: "discord_modify_guild",
    description:
      "Modify a guild's settings (PATCH /guilds/{guild_id}). Only the provided fields are sent. Requires the MANAGE_GUILD permission. Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      name: z.string().min(2).max(100).optional(),
      description: z.string().nullable().optional(),
      preferred_locale: z.string().optional(),
      system_channel_id: z.string().nullable().optional(),
      rules_channel_id: z.string().nullable().optional(),
      public_updates_channel_id: z.string().nullable().optional(),
      verification_level: z.number().int().min(0).max(4).optional(),
      explicit_content_filter: z.number().int().min(0).max(2).optional(),
      afk_timeout: z.number().int().optional(),
      afk_channel_id: z.string().nullable().optional(),
      icon: z.string().nullable().optional().describe("Image data URI (data:image/png;base64,...) or null."),
      owner_id: snowflake("New owner user ID.").optional(),
      splash: z.string().nullable().optional(),
      discovery_splash: z.string().nullable().optional(),
      banner: z.string().nullable().optional(),
    }),
    handler: (args, client) => {
      const { guild_id, ...body } = args;
      return client.request("PATCH", `/guilds/${seg(guild_id)}`, { body });
    },
  });

  add({
    name: "discord_list_guild_channels",
    description: "List all channels in a guild (GET /guilds/{guild_id}/channels). Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
    }),
    handler: (args, client) => client.request("GET", `/guilds/${seg(args.guild_id)}/channels`),
  });

  add({
    name: "discord_list_guild_members",
    description:
      "List guild members, paginated by user ID (GET /guilds/{guild_id}/members). Returns raw Discord JSON array.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      limit: z.number().int().min(1).max(1000).optional().describe("Maximum members to return (1-1000)."),
      after: snowflake("Return members with user ID after this ID.").optional(),
    }),
    handler: (args, client) =>
      client.request("GET", `/guilds/${seg(args.guild_id)}/members`, {
        query: { limit: args.limit, after: args.after },
      }),
  });

  add({
    name: "discord_search_guild_members",
    description:
      "Search guild members by username or nickname prefix (GET /guilds/{guild_id}/members/search). Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      query: z.string().min(1).describe("Username or nickname prefix to search for."),
      limit: z.number().int().min(1).max(1000).optional(),
    }),
    handler: (args, client) =>
      client.request("GET", `/guilds/${seg(args.guild_id)}/members/search`, {
        query: { query: args.query, limit: args.limit },
      }),
  });

  add({
    name: "discord_get_guild_member",
    description: "Get a guild member by guild and user ID (GET /guilds/{guild_id}/members/{user_id}). Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      user_id: snowflake("User ID."),
    }),
    handler: (args, client) =>
      client.request("GET", `/guilds/${seg(args.guild_id)}/members/${seg(args.user_id)}`),
  });

  add({
    name: "discord_list_guild_roles",
    description: "List all roles in a guild (GET /guilds/{guild_id}/roles). Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
    }),
    handler: (args, client) => client.request("GET", `/guilds/${seg(args.guild_id)}/roles`),
  });

  add({
    name: "discord_list_guild_emojis",
    description: "List custom emojis in a guild (GET /guilds/{guild_id}/emojis). Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
    }),
    handler: (args, client) => client.request("GET", `/guilds/${seg(args.guild_id)}/emojis`),
  });

  add({
    name: "discord_list_guild_invites",
    description: "List invites for a guild (GET /guilds/{guild_id}/invites). Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
    }),
    handler: (args, client) => client.request("GET", `/guilds/${seg(args.guild_id)}/invites`),
  });

  add({
    name: "discord_list_guild_bans",
    description: "List banned users in a guild (GET /guilds/{guild_id}/bans). Requires BAN_MEMBERS. Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      limit: z.number().int().min(1).max(1000).optional(),
      before: snowflake("Return bans before this user ID.").optional(),
      after: snowflake("Return bans after this user ID.").optional(),
    }),
    handler: (args, client) =>
      client.request("GET", `/guilds/${seg(args.guild_id)}/bans`, {
        query: { limit: args.limit, before: args.before, after: args.after },
      }),
  });

  add({
    name: "discord_get_guild_ban",
    description: "Get a guild ban for a user (GET /guilds/{guild_id}/bans/{user_id}). Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      user_id: snowflake("User ID."),
    }),
    handler: (args, client) =>
      client.request("GET", `/guilds/${seg(args.guild_id)}/bans/${seg(args.user_id)}`),
  });

  add({
    name: "discord_get_guild_audit_log",
    description:
      "Get a guild's audit log entries (GET /guilds/{guild_id}/audit-logs). Requires VIEW_AUDIT_LOG. Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      user_id: snowflake("Filter entries by the user who performed them.").optional(),
      action_type: z.number().int().optional().describe("Filter by audit log action type number."),
      before: snowflake("Entries before this entry ID.").optional(),
      after: snowflake("Entries after this entry ID.").optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    handler: (args, client) =>
      client.request("GET", `/guilds/${seg(args.guild_id)}/audit-logs`, {
        query: {
          user_id: args.user_id,
          action_type: args.action_type,
          before: args.before,
          after: args.after,
          limit: args.limit,
        },
      }),
  });

  add({
    name: "discord_list_active_threads",
    description:
      "List active threads in a guild (GET /guilds/{guild_id}/threads/active). Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
    }),
    handler: (args, client) =>
      client.request("GET", `/guilds/${seg(args.guild_id)}/threads/active`),
  });
}

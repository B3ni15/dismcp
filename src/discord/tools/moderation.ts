import { z } from "zod";
import { seg, snowflake, type AddTool } from "./shared";

export function registerModerationTools(add: AddTool): void {
  add({
    name: "discord_modify_guild_member",
    description:
      "Modify a guild member: nickname, roles, server mute/deaf, voice channel, or timeout (PATCH /guilds/{guild_id}/members/{user_id}). Only provided fields are sent. Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      user_id: snowflake("User ID."),
      nick: z.string().nullable().optional().describe("New nickname, or null to clear it."),
      roles: z.array(z.string()).optional().describe("Complete list of role IDs the member should have."),
      mute: z.boolean().optional().describe("Whether the member is server-muted."),
      deaf: z.boolean().optional().describe("Whether the member is server-deafened."),
      channel_id: z.string().nullable().optional().describe("Voice channel ID to move the member to, or null to disconnect."),
      communication_disabled_until: z.string().nullable().optional().describe("ISO8601 timeout expiry, or null to remove timeout."),
    }),
    handler: (args, client) => {
      const { guild_id, user_id, ...body } = args;
      return client.request("PATCH", `/guilds/${seg(guild_id)}/members/${seg(user_id)}`, { body });
    },
  });

  add({
    name: "discord_kick_member",
    description:
      "Remove a member from a guild (DELETE /guilds/{guild_id}/members/{user_id}). Requires KICK_MEMBERS. Returns 204 as {ok:true,status:204}.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      user_id: snowflake("User ID."),
    }),
    handler: (args, client) =>
      client.request("DELETE", `/guilds/${seg(args.guild_id)}/members/${seg(args.user_id)}`),
  });

  add({
    name: "discord_ban_member",
    description:
      "Ban a user from a guild (PUT /guilds/{guild_id}/bans/{user_id}). Requires BAN_MEMBERS. Optionally deletes recent messages. Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      user_id: snowflake("User ID."),
      delete_message_seconds: z
        .number()
        .int()
        .min(0)
        .max(604800)
        .optional()
        .describe("Delete messages from the last N seconds (0-604800)."),
    }),
    handler: (args, client) => {
      const body = args.delete_message_seconds !== undefined ? { delete_message_seconds: args.delete_message_seconds } : {};
      return client.request("PUT", `/guilds/${seg(args.guild_id)}/bans/${seg(args.user_id)}`, {
        body,
      });
    },
  });

  add({
    name: "discord_unban_member",
    description:
      "Unban a user from a guild (DELETE /guilds/{guild_id}/bans/{user_id}). Requires BAN_MEMBERS. Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      user_id: snowflake("User ID."),
    }),
    handler: (args, client) =>
      client.request("DELETE", `/guilds/${seg(args.guild_id)}/bans/${seg(args.user_id)}`),
  });

  add({
    name: "discord_add_member_role",
    description:
      "Add a role to a guild member (PUT /guilds/{guild_id}/members/{user_id}/roles/{role_id}). Requires MANAGE_ROLES. Returns 204 as {ok:true,status:204}.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      user_id: snowflake("User ID."),
      role_id: snowflake("Role ID."),
    }),
    handler: (args, client) =>
      client.request(
        "PUT",
        `/guilds/${seg(args.guild_id)}/members/${seg(args.user_id)}/roles/${seg(args.role_id)}`,
      ),
  });

  add({
    name: "discord_remove_member_role",
    description:
      "Remove a role from a guild member (DELETE /guilds/{guild_id}/members/{user_id}/roles/{role_id}). Requires MANAGE_ROLES. Returns 204 as {ok:true,status:204}.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      user_id: snowflake("User ID."),
      role_id: snowflake("Role ID."),
    }),
    handler: (args, client) =>
      client.request(
        "DELETE",
        `/guilds/${seg(args.guild_id)}/members/${seg(args.user_id)}/roles/${seg(args.role_id)}`,
      ),
  });

  add({
    name: "discord_create_role",
    description:
      "Create a role in a guild (POST /guilds/{guild_id}/roles). Requires MANAGE_ROLES. Returns raw Discord role JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      name: z.string().min(1).max(100),
      permissions: z.string().optional().describe("Permission bitfield as a string."),
      color: z.number().int().min(0).max(16777215).optional().describe("RGB color integer."),
      hoist: z.boolean().optional().describe("Display role members separately in the member list."),
      mentionable: z.boolean().optional(),
      icon: z.string().nullable().optional().describe("Role icon image data URI, or null."),
      unicode_emoji: z.string().nullable().optional().describe("Unicode emoji for the role, or null."),
    }),
    handler: (args, client) => {
      const { guild_id, ...body } = args;
      return client.request("POST", `/guilds/${seg(guild_id)}/roles`, { body });
    },
  });

  add({
    name: "discord_modify_role",
    description:
      "Modify a guild role (PATCH /guilds/{guild_id}/roles/{role_id}). Requires MANAGE_ROLES. Only provided fields are sent. Returns raw Discord role JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      role_id: snowflake("Role ID."),
      name: z.string().min(1).max(100).optional(),
      permissions: z.string().optional().describe("Permission bitfield as a string."),
      color: z.number().int().min(0).max(16777215).optional().describe("RGB color integer."),
      hoist: z.boolean().optional(),
      mentionable: z.boolean().optional(),
      icon: z.string().nullable().optional(),
      unicode_emoji: z.string().nullable().optional(),
      position: z.number().int().optional(),
    }),
    handler: (args, client) => {
      const { guild_id, role_id, ...body } = args;
      return client.request("PATCH", `/guilds/${seg(guild_id)}/roles/${seg(role_id)}`, { body });
    },
  });

  add({
    name: "discord_delete_role",
    description:
      "Delete a guild role (DELETE /guilds/{guild_id}/roles/{role_id}). Requires MANAGE_ROLES. Returns 204 as {ok:true,status:204}.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      role_id: snowflake("Role ID."),
    }),
    handler: (args, client) =>
      client.request("DELETE", `/guilds/${seg(args.guild_id)}/roles/${seg(args.role_id)}`),
  });
}

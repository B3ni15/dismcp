import { z } from "zod";
import { seg, snowflake, type AddTool } from "./shared";

const permissionOverwrite = z.object({
  id: z.string().min(1).describe("Role or user ID this overwrite applies to."),
  type: z.union([z.literal(0), z.literal(1)]).describe("0 = role, 1 = member."),
  allow: z.string().optional().describe("Allowed permission bitfield as a string."),
  deny: z.string().optional().describe("Denied permission bitfield as a string."),
});

const channelFields = {
  topic: z.string().nullable().optional(),
  nsfw: z.boolean().optional(),
  rate_limit_per_user: z.number().int().min(0).max(21600).optional(),
  position: z.number().int().optional(),
  parent_id: z.string().nullable().optional(),
  permission_overwrites: z.array(permissionOverwrite).optional(),
  bitrate: z.number().int().optional(),
  user_limit: z.number().int().optional(),
  rtc_region: z.string().nullable().optional(),
  video_quality_mode: z.number().int().optional(),
  default_auto_archive_duration: z.number().int().optional(),
  flags: z.number().int().optional(),
};

export function registerChannelTools(add: AddTool): void {
  add({
    name: "discord_get_channel",
    description: "Get a channel by ID (GET /channels/{channel_id}). Returns raw Discord JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
    }),
    handler: (args, client) => client.request("GET", `/channels/${seg(args.channel_id)}`),
  });

  add({
    name: "discord_create_guild_channel",
    description:
      "Create a channel in a guild (POST /guilds/{guild_id}/channels). Requires MANAGE_CHANNELS. Returns the raw Discord channel JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      name: z.string().min(1).max(100),
      type: z
        .number()
        .int()
        .describe("Channel type: 0 text, 2 voice, 4 category, 5 announcement, 13 stage, 15 forum, 16 media."),
      ...channelFields,
    }),
    handler: (args, client) => {
      const { guild_id, ...body } = args;
      return client.request("POST", `/guilds/${seg(guild_id)}/channels`, { body });
    },
  });

  add({
    name: "discord_modify_channel",
    description:
      "Modify a channel's settings (PATCH /channels/{channel_id}). Only provided fields are sent. Requires MANAGE_CHANNELS. Returns raw Discord JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
      name: z.string().min(1).max(100).optional(),
      type: z.number().int().optional(),
      ...channelFields,
    }),
    handler: (args, client) => {
      const { channel_id, ...body } = args;
      return client.request("PATCH", `/channels/${seg(channel_id)}`, { body });
    },
  });

  add({
    name: "discord_delete_channel",
    description:
      "Delete a channel (DELETE /channels/{channel_id}). Requires MANAGE_CHANNELS. Returns raw Discord JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
    }),
    handler: (args, client) => client.request("DELETE", `/channels/${seg(args.channel_id)}`),
  });

  add({
    name: "discord_create_invite",
    description:
      "Create an invite for a channel (POST /channels/{channel_id}/invites). Requires CREATE_INSTANT_INVITE. Returns raw Discord JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
      max_age: z.number().int().min(0).optional().describe("Invite lifetime in seconds; 0 = never expires."),
      max_uses: z.number().int().min(0).optional().describe("Maximum uses; 0 = unlimited."),
      temporary: z.boolean().optional().describe("Whether membership is temporary."),
      unique: z.boolean().optional().describe("Create a new unique invite instead of reusing one."),
      target_type: z.number().int().optional().describe("Target type (e.g. 1 stream, 2 embedded application)."),
      target_user_id: snowflake("Target user ID for the invite.").optional(),
      target_application_id: snowflake("Target application ID for the invite.").optional(),
    }),
    handler: (args, client) => {
      const { channel_id, ...body } = args;
      return client.request("POST", `/channels/${seg(channel_id)}/invites`, { body });
    },
  });

  add({
    name: "discord_list_pins",
    description: "List pinned messages in a channel (GET /channels/{channel_id}/pins). Returns raw Discord JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
    }),
    handler: (args, client) => client.request("GET", `/channels/${seg(args.channel_id)}/pins`),
  });

  add({
    name: "discord_pin_message",
    description: "Pin a message in a channel (PUT /channels/{channel_id}/pins/{message_id}). Requires MANAGE_MESSAGES. Returns raw Discord JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
      message_id: snowflake("Message ID."),
    }),
    handler: (args, client) =>
      client.request("PUT", `/channels/${seg(args.channel_id)}/pins/${seg(args.message_id)}`),
  });

  add({
    name: "discord_unpin_message",
    description: "Unpin a message in a channel (DELETE /channels/{channel_id}/pins/{message_id}). Requires MANAGE_MESSAGES. Returns raw Discord JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
      message_id: snowflake("Message ID."),
    }),
    handler: (args, client) =>
      client.request("DELETE", `/channels/${seg(args.channel_id)}/pins/${seg(args.message_id)}`),
  });

  add({
    name: "discord_start_thread",
    description:
      "Start a thread in a channel (POST /channels/{channel_id}/threads), or from an existing message when message_id is provided (POST /channels/{channel_id}/messages/{message_id}/threads). Returns raw Discord channel JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Parent channel ID."),
      name: z.string().min(1).max(100),
      message_id: snowflake("Start the thread from this message (optional).").optional(),
      type: z
        .number()
        .int()
        .describe("Thread type for non-message threads: 10 announcement, 11 public, 12 private. Defaults to 11.")
        .optional(),
      auto_archive_duration: z.number().int().describe("Minutes of inactivity before auto-archive (60, 1440, 4320, 10080).").optional(),
      rate_limit_per_user: z.number().int().min(0).max(21600).optional(),
    }),
    handler: (args, client) => {
      if (args.message_id) {
        return client.request(
          "POST",
          `/channels/${seg(args.channel_id)}/messages/${seg(args.message_id)}/threads`,
          {
            body: {
              name: args.name,
              auto_archive_duration: args.auto_archive_duration,
              rate_limit_per_user: args.rate_limit_per_user,
            },
          },
        );
      }
      return client.request("POST", `/channels/${seg(args.channel_id)}/threads`, {
        body: {
          name: args.name,
          type: args.type ?? 11,
          auto_archive_duration: args.auto_archive_duration,
          rate_limit_per_user: args.rate_limit_per_user,
        },
      });
    },
  });

  add({
    name: "discord_join_thread",
    description: "Join a thread (PUT /channels/{channel_id}/thread-members/@me). Returns raw Discord JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Thread channel ID."),
    }),
    handler: (args, client) =>
      client.request("PUT", `/channels/${seg(args.channel_id)}/thread-members/@me`),
  });

  add({
    name: "discord_leave_thread",
    description: "Leave a thread (DELETE /channels/{channel_id}/thread-members/@me). Returns raw Discord JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Thread channel ID."),
    }),
    handler: (args, client) =>
      client.request("DELETE", `/channels/${seg(args.channel_id)}/thread-members/@me`),
  });
}

import { z } from "zod";
import { toolError } from "../../auth";
import { jsonRecord, seg, snowflake, type AddTool } from "./shared";

export function registerMessageTools(add: AddTool): void {
  add({
    name: "discord_get_messages",
    description:
      "Fetch messages from a channel (GET /channels/{channel_id}/messages), newest first by default. Use before/after/around with a message ID to paginate. Returns raw Discord JSON array.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
      limit: z.number().int().min(1).max(100).optional().describe("Number of messages (1-100, default 50)."),
      before: snowflake("Get messages before this message ID.").optional(),
      after: snowflake("Get messages after this message ID.").optional(),
      around: snowflake("Get messages around this message ID.").optional(),
    }),
    handler: (args, client) =>
      client.request("GET", `/channels/${seg(args.channel_id)}/messages`, {
        query: {
          limit: args.limit,
          before: args.before,
          after: args.after,
          around: args.around,
        },
      }),
  });

  add({
    name: "discord_get_message",
    description: "Get a single message by channel and message ID (GET /channels/{channel_id}/messages/{message_id}). Returns raw Discord JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
      message_id: snowflake("Message ID."),
    }),
    handler: (args, client) =>
      client.request("GET", `/channels/${seg(args.channel_id)}/messages/${seg(args.message_id)}`),
  });

  add({
    name: "discord_search_messages",
    description:
      "Search messages in a guild (GET /guilds/{guild_id}/messages/search). All filters are optional and combined. Returns raw Discord JSON.",
    inputSchema: z.object({
      guild_id: snowflake("Guild ID."),
      content: z.string().optional().describe("Text content to search for."),
      channel_id: snowflake("Restrict search to this channel ID.").optional(),
      author_id: snowflake("Restrict search to messages authored by this user ID.").optional(),
      mentions: snowflake("Restrict search to messages mentioning this user ID.").optional(),
      has: z.string().optional().describe("Filter by attachment type (image, video, file, sound, link, embed, poll, snapshot)."),
      max_id: snowflake("Only messages with ID at or before this ID.").optional(),
      min_id: snowflake("Only messages with ID at or after this ID.").optional(),
      limit: z.number().int().min(1).max(25).optional(),
      offset: z.number().int().min(0).max(9975).optional(),
      sort_by: z.enum(["timestamp", "relevance"]).optional(),
      sort_order: z.enum(["asc", "desc"]).optional(),
    }),
    handler: (args, client) => {
      const { guild_id, ...query } = args;
      return client.request("GET", `/guilds/${seg(guild_id)}/messages/search`, { query });
    },
  });

  add({
    name: "discord_send_message",
    description:
      "Send a message to a channel (POST /channels/{channel_id}/messages). Provide content and/or embeds. To reply, set message_reference.message_id. Returns the raw created message JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
      content: z.string().max(4000).optional().describe("Message text (up to 2000 characters for normal users)."),
      embeds: z.array(jsonRecord()).optional().describe("Array of Discord embed objects."),
      tts: z.boolean().optional(),
      message_reference: z
        .object({
          message_id: z.string().min(1),
          channel_id: z.string().optional(),
          guild_id: z.string().optional(),
          fail_if_not_exists: z.boolean().optional(),
        })
        .optional()
        .describe("Reply reference; set message_id to reply to a message."),
      allowed_mentions: jsonRecord().optional(),
      sticker_ids: z.array(z.string()).optional(),
      flags: z.number().int().optional(),
    }),
    handler: (args, client) => {
      const { channel_id, ...body } = args;
      if (!body.content && !(body.embeds && body.embeds.length > 0) && !(body.sticker_ids && body.sticker_ids.length > 0)) {
        return Promise.resolve({
          ok: false as const,
          result: toolError("discord_send_message requires content, embeds, or sticker_ids."),
        });
      }
      return client.request("POST", `/channels/${seg(channel_id)}/messages`, { body });
    },
  });

  add({
    name: "discord_edit_message",
    description:
      "Edit a message authored by the authenticated user (PATCH /channels/{channel_id}/messages/{message_id}). Only provided fields are sent. Returns raw Discord JSON.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
      message_id: snowflake("Message ID."),
      content: z.string().max(4000).optional(),
      embeds: z.array(jsonRecord()).optional(),
      flags: z.number().int().optional(),
      allowed_mentions: jsonRecord().optional(),
    }),
    handler: (args, client) => {
      const { channel_id, message_id, ...body } = args;
      return client.request("PATCH", `/channels/${seg(channel_id)}/messages/${seg(message_id)}`, { body });
    },
  });

  add({
    name: "discord_delete_message",
    description: "Delete a message (DELETE /channels/{channel_id}/messages/{message_id}). Returns 204 as {ok:true,status:204}.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
      message_id: snowflake("Message ID."),
    }),
    handler: (args, client) =>
      client.request("DELETE", `/channels/${seg(args.channel_id)}/messages/${seg(args.message_id)}`),
  });

  add({
    name: "discord_add_reaction",
    description:
      "Add a reaction to a message (PUT /channels/{channel_id}/messages/{message_id}/reactions/{emoji}/@me). The emoji can be a unicode emoji or name:id for custom emojis. Returns 204 as {ok:true,status:204}.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
      message_id: snowflake("Message ID."),
      emoji: z.string().min(1).describe("Unicode emoji (e.g. 👍) or custom emoji in name:id format."),
    }),
    handler: (args, client) =>
      client.request(
        "PUT",
        `/channels/${seg(args.channel_id)}/messages/${seg(args.message_id)}/reactions/${seg(args.emoji)}/@me`,
      ),
  });

  add({
    name: "discord_remove_own_reaction",
    description:
      "Remove the authenticated user's own reaction from a message (DELETE /channels/{channel_id}/messages/{message_id}/reactions/{emoji}/@me). Returns 204 as {ok:true,status:204}.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
      message_id: snowflake("Message ID."),
      emoji: z.string().min(1).describe("Unicode emoji or custom emoji in name:id format."),
    }),
    handler: (args, client) =>
      client.request(
        "DELETE",
        `/channels/${seg(args.channel_id)}/messages/${seg(args.message_id)}/reactions/${seg(args.emoji)}/@me`,
      ),
  });

  add({
    name: "discord_list_reactions",
    description:
      "List users who reacted with a specific emoji (GET /channels/{channel_id}/messages/{message_id}/reactions/{emoji}). Returns raw Discord JSON array.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
      message_id: snowflake("Message ID."),
      emoji: z.string().min(1).describe("Unicode emoji or custom emoji in name:id format."),
      limit: z.number().int().min(1).max(100).optional(),
      after: snowflake("List users after this user ID.").optional(),
    }),
    handler: (args, client) =>
      client.request(
        "GET",
        `/channels/${seg(args.channel_id)}/messages/${seg(args.message_id)}/reactions/${seg(args.emoji)}`,
        { query: { limit: args.limit, after: args.after } },
      ),
  });

  add({
    name: "discord_trigger_typing",
    description:
      "Show the typing indicator in a channel (POST /channels/{channel_id}/typing). Returns 204 as {ok:true,status:204}.",
    inputSchema: z.object({
      channel_id: snowflake("Channel ID."),
    }),
    handler: (args, client) => client.request("POST", `/channels/${seg(args.channel_id)}/typing`),
  });
}

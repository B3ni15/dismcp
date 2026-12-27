import { z } from "zod";
import { seg, snowflake, type AddTool } from "./shared";

export function registerAccountTools(add: AddTool): void {
  add({
    name: "discord_get_me",
    description: "Get the authenticated Discord user's profile (GET /users/@me). Returns raw Discord JSON.",
    inputSchema: z.object({}),
    handler: (_args, client) => client.request("GET", "/users/@me"),
  });

  add({
    name: "discord_get_user",
    description: "Get a Discord user's public profile by ID (GET /users/{user_id}). Returns raw Discord JSON.",
    inputSchema: z.object({
      user_id: snowflake("Discord user ID (snowflake string)."),
    }),
    handler: (args, client) => client.request("GET", `/users/${seg(args.user_id)}`),
  });

  add({
    name: "discord_list_guilds",
    description:
      "List the guilds (servers) the authenticated user is a member of (GET /users/@me/guilds). Returns raw Discord JSON.",
    inputSchema: z.object({
      limit: z.number().int().min(1).max(200).optional().describe("Maximum number of guilds to return."),
      before: snowflake("Return guilds before this guild ID.").optional(),
      after: snowflake("Return guilds after this guild ID.").optional(),
      with_counts: z.boolean().optional().describe("Include approximate member and presence counts."),
    }),
    handler: (args, client) =>
      client.request("GET", "/users/@me/guilds", {
        query: {
          limit: args.limit,
          before: args.before,
          after: args.after,
          with_counts: args.with_counts,
        },
      }),
  });

  add({
    name: "discord_list_dms",
    description:
      "List the authenticated user's DM and group DM channels (GET /users/@me/channels). Returns raw Discord JSON.",
    inputSchema: z.object({}),
    handler: (_args, client) => client.request("GET", "/users/@me/channels"),
  });

  add({
    name: "discord_create_dm",
    description:
      "Open a DM channel with a user (POST /users/@me/channels with recipient_id). Returns the raw Discord channel JSON.",
    inputSchema: z.object({
      recipient_id: snowflake("User ID to open a DM with."),
    }),
    handler: (args, client) =>
      client.request("POST", "/users/@me/channels", {
        body: { recipient_id: args.recipient_id },
      }),
  });

  add({
    name: "discord_list_relationships",
    description:
      "List the authenticated user's relationships: friends, blocked users, incoming and outgoing friend requests (GET /users/@me/relationships). Returns raw Discord JSON.",
    inputSchema: z.object({}),
    handler: (_args, client) => client.request("GET", "/users/@me/relationships"),
  });

  add({
    name: "discord_send_friend_request",
    description:
      "Send a friend request to a user, or accept a pending incoming request from them (PUT /users/@me/relationships/{user_id}). Returns raw Discord JSON.",
    inputSchema: z.object({
      user_id: snowflake("Target user ID (snowflake string)."),
      discriminator: z
        .string()
        .optional()
        .describe("Deprecated legacy discriminator, if the target account still uses one."),
    }),
    handler: (args, client) =>
      client.request("PUT", `/users/@me/relationships/${seg(args.user_id)}`, {
        body: args.discriminator ? { discriminator: args.discriminator } : {},
      }),
  });

  add({
    name: "discord_remove_relationship",
    description:
      "Remove a relationship: unfriend, cancel an outgoing friend request, or decline an incoming one (DELETE /users/@me/relationships/{user_id}). Returns raw Discord JSON.",
    inputSchema: z.object({
      user_id: snowflake("User ID whose relationship should be removed."),
    }),
    handler: (args, client) =>
      client.request("DELETE", `/users/@me/relationships/${seg(args.user_id)}`),
  });

  add({
    name: "discord_get_invite",
    description: "Get an invite by code, including the guild and channel it points to (GET /invites/{code}). Returns raw Discord JSON.",
    inputSchema: z.object({
      code: z.string().min(1).describe("Invite code or full Discord invite URL."),
      with_counts: z.boolean().optional().describe("Include approximate member counts."),
      with_expiration: z.boolean().optional().describe("Include the invite expiration timestamp."),
    }),
    handler: (args, client) => {
      const raw = args.code.trim();
      const code = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw;
      return client.request("GET", `/invites/${seg(code)}`, {
        query: { with_counts: args.with_counts, with_expiration: args.with_expiration },
      });
    },
  });
}

import { z } from "zod";
import type { AddTool } from "./shared";

const target = {
  username: z.string().optional().describe("Instagram username (with or without @). Omit to use the signed-in user."),
  user_id: z.string().optional().describe("Numeric Instagram user id; looked up from username when omitted."),
};

export function registerMediaTools(add: AddTool): void {
  add({
    name: "instagram_list_user_media",
    description: "List an Instagram user's posts, newest first, with captions, media URLs, likes and comment counts.",
    inputSchema: z.object({
      ...target,
      count: z.number().int().min(1).max(50).optional().describe("Posts per page, 12 at most by default."),
      max_id: z.string().optional().describe("max_id from the previous page."),
    }),
    handler: (args, client) =>
      client.listUserMedia({
        username: args.username,
        userId: args.user_id,
        count: args.count,
        maxId: args.max_id,
      }),
  });
  add({
    name: "instagram_list_user_reels",
    description: "List an Instagram user's Reels, newest first, with captions, play counts and media URLs.",
    inputSchema: z.object({
      ...target,
      count: z.number().int().min(1).max(50).optional().describe("Reels per page, 12 at most by default."),
      max_id: z.string().optional().describe("max_id from the previous page."),
    }),
    handler: (args, client) =>
      client.listUserReels({
        username: args.username,
        userId: args.user_id,
        count: args.count,
        maxId: args.max_id,
      }),
  });
  add({
    name: "instagram_get_media",
    description:
      "Get one Instagram post or Reel by numeric media id (or shortcode converted to id): caption, author, media URLs, likes and comments.",
    inputSchema: z.object({
      media_id: z.string().min(1).describe("Instagram numeric media id or shortcode."),
    }),
    handler: (args, client) => client.getMedia(args.media_id),
  });
  add({
    name: "instagram_get_feed",
    description: "Get the signed-in user's Instagram home feed, newest first.",
    inputSchema: z.object({
      count: z.number().int().min(1).max(50).optional().describe("Posts to return, 12 at most by default."),
      max_id: z.string().optional().describe("max_id from the previous page."),
    }),
    handler: (args, client) => client.getFeed({ count: args.count, maxId: args.max_id }),
  });
  add({
    name: "instagram_list_stories",
    description: "List the current Instagram stories of a user (the signed-in user when no username or id is given).",
    inputSchema: z.object({ ...target }),
    handler: (args, client) => client.listStories({ username: args.username, userId: args.user_id }),
  });
}

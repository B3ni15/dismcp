import { z } from "zod";
import type { AddTool } from "./shared";

export function registerProfileTools(add: AddTool): void {
  add({
    name: "instagram_get_profile",
    description:
      "Get the signed-in user's Instagram profile: username, name, bio, avatar, follower/following counts and post count.",
    inputSchema: z.object({}),
    handler: (_args, client) => client.getProfile(),
  });
  add({
    name: "instagram_get_user",
    description: "Get an Instagram user's public profile by username (with or without @): stats, bio, avatar and user id.",
    inputSchema: z.object({
      username: z.string().min(1).describe("Instagram username, e.g. instagram or @instagram."),
    }),
    handler: (args, client) => client.getUser(args.username),
  });
  add({
    name: "instagram_search_users",
    description: "Search Instagram users by name or username.",
    inputSchema: z.object({
      query: z.string().min(1).describe("Name or username to search for."),
      count: z.number().int().min(1).max(50).optional().describe("Results to return, 30 at most by default."),
    }),
    handler: (args, client) => client.searchUsers(args.query, args.count),
  });
  add({
    name: "instagram_get_hashtag",
    description: "Get Instagram hashtag details: post count, related tags and top media preview.",
    inputSchema: z.object({
      hashtag: z.string().min(1).describe("Hashtag with or without #."),
    }),
    handler: (args, client) => client.getHashtag(args.hashtag),
  });
}

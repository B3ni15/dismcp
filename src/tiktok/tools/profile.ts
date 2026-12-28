import { z } from "zod";
import type { AddTool } from "./shared";

export function registerProfileTools(add: AddTool): void {
  add({
    name: "tiktok_get_profile",
    description:
      "Get the signed-in user's TikTok profile: name, @username, bio, avatar, followers, following, total likes and video count.",
    inputSchema: z.object({}),
    handler: (_args, client) => client.getProfile(),
  });
  add({
    name: "tiktok_get_user",
    description: "Get a TikTok user's public profile by username (with or without @): stats, bio and avatar.",
    inputSchema: z.object({
      username: z.string().min(1).describe("TikTok username, e.g. tiktok or @tiktok."),
    }),
    handler: (args, client) => client.getUser(args.username),
  });
}

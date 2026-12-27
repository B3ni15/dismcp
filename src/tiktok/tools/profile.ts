import { z } from "zod";
import type { AddTool } from "./shared";

const PROFILE_FIELDS = [
  "open_id",
  "display_name",
  "username",
  "avatar_large_url",
  "bio_description",
  "profile_deep_link",
  "is_verified",
  "follower_count",
  "following_count",
  "likes_count",
  "video_count",
] as const;

export function registerProfileTools(add: AddTool): void {
  add({
    name: "tiktok_get_profile",
    description: "Get the signed-in user's TikTok profile: name, bio, followers, total likes and number of videos.",
    inputSchema: z.object({}),
    handler: (_args, client) => client.request("/user/info/", { fields: PROFILE_FIELDS }),
  });
}

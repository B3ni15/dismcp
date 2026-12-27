import { z } from "zod";
import type { AddTool } from "./shared";

const VIDEO_FIELDS = [
  "id",
  "title",
  "video_description",
  "create_time",
  "duration",
  "share_url",
  "cover_image_url",
  "view_count",
  "like_count",
  "comment_count",
  "share_count",
] as const;

export function registerVideoTools(add: AddTool): void {
  add({
    name: "tiktok_list_videos",
    description: "List the user's own public videos, newest first, with views, likes, comments and shares.",
    inputSchema: z.object({
      max_count: z.number().int().min(1).max(20).optional().describe("Videos per page, 20 at most."),
      cursor: z.number().int().optional().describe("cursor from the previous page, or a time in ms to start before."),
    }),
    handler: (args, client) => client.request("/video/list/", { fields: VIDEO_FIELDS, body: args }),
  });
  add({
    name: "tiktok_get_videos",
    description: "Get the current details and numbers of the user's own videos by ID.",
    inputSchema: z.object({ video_ids: z.array(z.string().min(1)).min(1).max(20) }),
    handler: (args, client) => client.request("/video/query/", { fields: VIDEO_FIELDS, body: { filters: args } }),
  });
}

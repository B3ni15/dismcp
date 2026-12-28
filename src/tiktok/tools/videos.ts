import { z } from "zod";
import type { AddTool } from "./shared";

export function registerVideoTools(add: AddTool): void {
  add({
    name: "tiktok_list_videos",
    description: "List the signed-in user's own videos, newest first, with views, likes, comments and shares.",
    inputSchema: z.object({
      max_count: z.number().int().min(1).max(35).optional().describe("Videos per page, 35 at most."),
      cursor: z.union([z.number().int(), z.string()]).optional().describe("cursor from the previous page."),
    }),
    handler: (args, client) => client.listOwnVideos({ maxCount: args.max_count, cursor: args.cursor }),
  });
  add({
    name: "tiktok_list_user_videos",
    description: "List another TikTok user's public videos by username, newest first.",
    inputSchema: z.object({
      username: z.string().min(1).describe("TikTok username, e.g. tiktok or @tiktok."),
      max_count: z.number().int().min(1).max(35).optional().describe("Videos per page, 35 at most."),
      cursor: z.union([z.number().int(), z.string()]).optional().describe("cursor from the previous page."),
    }),
    handler: (args, client) =>
      client.listVideos({ username: args.username, maxCount: args.max_count, cursor: args.cursor }),
  });
  add({
    name: "tiktok_get_video",
    description:
      "Get one TikTok video by ID: caption, author, stats, music, play/download links and caption tracks. Use tiktok_get_transcript to read what is said.",
    inputSchema: z.object({ video_id: z.string().min(1).describe("TikTok video / aweme ID.") }),
    handler: (args, client) => client.getVideo(args.video_id),
  });
  add({
    name: "tiktok_get_videos",
    description: "Get details for up to 20 TikTok videos by ID.",
    inputSchema: z.object({
      video_ids: z.array(z.string().min(1)).min(1).max(20),
    }),
    handler: (args, client) => client.getVideos(args.video_ids),
  });
  add({
    name: "tiktok_get_transcript",
    description:
      "Read the spoken text of a TikTok video (auto-generated captions) so you can summarise or answer questions about it.",
    inputSchema: z.object({ video_id: z.string().min(1).describe("TikTok video / aweme ID.") }),
    handler: (args, client) => client.getTranscript(args.video_id),
  });
  add({
    name: "tiktok_get_feed",
    description: "Get the For You or Following video feed with captions, authors and stats.",
    inputSchema: z.object({
      type: z.enum(["foryou", "following"]).optional().describe("Feed type; default foryou."),
      max_count: z.number().int().min(1).max(30).optional().describe("Videos to return, 30 at most."),
      cursor: z.number().int().optional().describe("cursor from the previous page."),
    }),
    handler: (args, client) =>
      client.getFeed({ type: args.type, count: args.max_count, cursor: args.cursor }),
  });
}

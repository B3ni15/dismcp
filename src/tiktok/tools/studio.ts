import { z } from "zod";
import type { AddTool } from "./shared";

export function registerStudioTools(add: AddTool): void {
  add({
    name: "tiktok_studio_videos",
    description:
      "List the user's videos from TikTok Creator Studio (the content manager), with status and stats. Uses the Studio API.",
    inputSchema: z.object({
      cursor: z.number().int().min(0).optional().describe("Cursor from the previous page (default 0)."),
      size: z.number().int().min(1).max(50).optional().describe("Items per page, 50 at most."),
    }),
    handler: (args, client) => client.studioVideos({ cursor: args.cursor, size: args.size }),
  });
  add({
    name: "tiktok_upload_video",
    description:
      "Upload a video file from a public https URL through TikTok Creator Studio and publish it. Confirm the video, caption and privacy with the user first. Defaults to private.",
    inputSchema: z.object({
      video_url: z.string().url().describe("Public https link to an MP4, MOV or WebM file, 64 MB at most."),
      caption: z.string().max(2200).optional().describe("Caption / description, max 2200 characters."),
      visibility: z.enum(["public", "friends", "private"]).optional().describe("Who can see the post; default private."),
      allow_comment: z.boolean().optional().describe("Allow comments; default true."),
      allow_duet: z.boolean().optional().describe("Allow duets; default true."),
      allow_stitch: z.boolean().optional().describe("Allow stitches; default true."),
      schedule_seconds: z.number().int().min(0).max(864_000).optional().describe("Seconds until publish (0 now, or 900-864000)."),
    }),
    handler: (args, client) =>
      client.uploadVideo({
        videoUrl: args.video_url,
        caption: args.caption,
        visibility: args.visibility,
        allowComment: args.allow_comment,
        allowDuet: args.allow_duet,
        allowStitch: args.allow_stitch,
        scheduleSeconds: args.schedule_seconds,
      }),
  });
}

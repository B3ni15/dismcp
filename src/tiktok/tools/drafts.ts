import { z } from "zod";
import type { AddTool } from "./shared";

export function registerDraftTools(add: AddTool): void {
  add({
    name: "tiktok_upload_draft",
    description:
      "Send a video to the user's TikTok as a draft. It is not posted: the user finishes and posts it in the TikTok app. " +
      "Confirm the video with the user first. TikTok allows 5 unposted drafts per 24 hours.",
    inputSchema: z.object({
      video_url: z.string().url().describe("Public https link to an MP4, MOV or WebM file, 64 MB at most."),
    }),
    handler: (args, client) => client.uploadDraft(args.video_url),
  });
  add({
    name: "tiktok_get_upload_status",
    description: "Check a draft sent with tiktok_upload_draft. SEND_TO_USER_INBOX means it is waiting in the TikTok app.",
    inputSchema: z.object({ publish_id: z.string().min(1) }),
    handler: (args, client) => client.request("/post/publish/status/fetch/", { body: args }),
  });
}

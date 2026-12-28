import { z } from "zod";
import type { AddTool } from "./shared";

export function registerSocialTools(add: AddTool): void {
  add({
    name: "tiktok_like_video",
    description:
      "Like or unlike a TikTok video as the signed-in user. This changes a real account: confirm with the user first.",
    inputSchema: z.object({
      video_id: z.string().min(1).describe("TikTok video / aweme ID."),
      liked: z.boolean().optional().describe("true to like (default), false to remove the like."),
    }),
    handler: (args, client) => client.likeVideo(args.video_id, args.liked ?? true),
  });
  add({
    name: "tiktok_favorite_video",
    description:
      "Add or remove a TikTok video from Favorites. This changes a real account: confirm with the user first.",
    inputSchema: z.object({
      video_id: z.string().min(1).describe("TikTok video / aweme ID."),
      favorite: z.boolean().optional().describe("true to add (default), false to remove."),
      sec_uid: z.string().optional().describe("Author secUid; looked up automatically when omitted."),
    }),
    handler: (args, client) => client.favoriteVideo(args.video_id, args.favorite ?? true, args.sec_uid),
  });
  add({
    name: "tiktok_follow_user",
    description:
      "Follow or unfollow a TikTok user. This changes a real account: confirm with the user first.",
    inputSchema: z.object({
      user_id: z.string().min(1).describe("TikTok numeric user ID."),
      sec_user_id: z.string().min(1).describe("TikTok secUid of the user."),
      follow: z.boolean().optional().describe("true to follow (default), false to unfollow."),
    }),
    handler: (args, client) => client.followUser(args.user_id, args.sec_user_id, args.follow ?? true),
  });
  add({
    name: "tiktok_list_comments",
    description: "List comments on a TikTok video.",
    inputSchema: z.object({
      video_id: z.string().min(1).describe("TikTok video / aweme ID."),
      count: z.number().int().min(1).max(50).optional().describe("Comments per page, 50 at most."),
      cursor: z.number().int().optional().describe("cursor from the previous page."),
      referer: z.string().url().optional().describe("Optional referer URL of the video page."),
    }),
    handler: (args, client) =>
      client.getComments({ awemeId: args.video_id, count: args.count, cursor: args.cursor, referer: args.referer }),
  });
  add({
    name: "tiktok_post_comment",
    description:
      "Post a comment or reply on a TikTok video. This changes a real account: confirm the text and target with the user first.",
    inputSchema: z.object({
      video_id: z.string().min(1).describe("TikTok video / aweme ID."),
      text: z.string().min(1).max(2000).describe("Comment text."),
      reply_to_comment_id: z.string().optional().describe("Comment ID to reply to, if any."),
    }),
    handler: (args, client) => client.postComment(args.video_id, args.text, args.reply_to_comment_id),
  });
  add({
    name: "tiktok_delete_comment",
    description: "Delete one of the user's own comments. Confirm with the user first.",
    inputSchema: z.object({
      video_id: z.string().min(1).describe("TikTok video / aweme ID."),
      comment_id: z.string().min(1).describe("Comment ID (cid)."),
    }),
    handler: (args, client) => client.deleteComment(args.video_id, args.comment_id),
  });
  add({
    name: "tiktok_like_comment",
    description: "Like or unlike a TikTok comment. Confirm with the user first.",
    inputSchema: z.object({
      video_id: z.string().min(1).describe("TikTok video / aweme ID."),
      comment_id: z.string().min(1).describe("Comment ID (cid)."),
      liked: z.boolean().optional().describe("true to like (default), false to remove."),
    }),
    handler: (args, client) => client.likeComment(args.video_id, args.comment_id, args.liked ?? true),
  });
  add({
    name: "tiktok_delete_video",
    description: "Delete one of the user's own videos. Destructive: confirm with the user first.",
    inputSchema: z.object({ video_id: z.string().min(1).describe("TikTok video / aweme ID.") }),
    handler: (args, client) => client.deleteVideo(args.video_id),
  });
  add({
    name: "tiktok_set_video_visibility",
    description: "Change one of the user's own videos between public, friends-only and private.",
    inputSchema: z.object({
      video_id: z.string().min(1).describe("TikTok video / aweme ID."),
      visibility: z.enum(["public", "friends", "private"]),
    }),
    handler: (args, client) => client.setVideoVisibility(args.video_id, args.visibility),
  });
}

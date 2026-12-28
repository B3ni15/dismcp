import { z } from "zod";
import type { AddTool } from "./shared";

const target = {
  username: z.string().optional().describe("Instagram username (with or without @)."),
  user_id: z.string().optional().describe("Numeric Instagram user id; looked up from username when omitted."),
};

export function registerSocialTools(add: AddTool): void {
  add({
    name: "instagram_like_media",
    description:
      "Like or unlike an Instagram post or Reel as the signed-in user. This changes a real account: confirm with the user first.",
    inputSchema: z.object({
      media_id: z.string().min(1).describe("Instagram numeric media id or shortcode."),
      liked: z.boolean().optional().describe("true to like (default), false to remove the like."),
    }),
    handler: (args, client) => client.likeMedia(args.media_id, args.liked ?? true),
  });
  add({
    name: "instagram_save_media",
    description:
      "Save or unsave an Instagram post or Reel to the signed-in user's Saved list. This changes a real account: confirm with the user first.",
    inputSchema: z.object({
      media_id: z.string().min(1).describe("Instagram numeric media id or shortcode."),
      save: z.boolean().optional().describe("true to save (default), false to unsave."),
    }),
    handler: (args, client) => client.saveMedia(args.media_id, args.save ?? true),
  });
  add({
    name: "instagram_follow_user",
    description:
      "Follow or unfollow an Instagram user. This changes a real account: confirm with the user first.",
    inputSchema: z.object({
      ...target,
      follow: z.boolean().optional().describe("true to follow (default), false to unfollow."),
    }),
    handler: (args, client) =>
      client.followUser({ username: args.username, userId: args.user_id, follow: args.follow ?? true }),
  });
  add({
    name: "instagram_list_followers",
    description: "List the followers of an Instagram user (the signed-in user by default).",
    inputSchema: z.object({
      ...target,
      count: z.number().int().min(1).max(50).optional().describe("Users per page, 24 at most by default."),
      max_id: z.string().optional().describe("max_id from the previous page."),
    }),
    handler: (args, client) =>
      client.listFollowers({
        username: args.username,
        userId: args.user_id,
        count: args.count,
        maxId: args.max_id,
      }),
  });
  add({
    name: "instagram_list_following",
    description: "List the accounts an Instagram user follows (the signed-in user by default).",
    inputSchema: z.object({
      ...target,
      count: z.number().int().min(1).max(50).optional().describe("Users per page, 24 at most by default."),
      max_id: z.string().optional().describe("max_id from the previous page."),
    }),
    handler: (args, client) =>
      client.listFollowing({
        username: args.username,
        userId: args.user_id,
        count: args.count,
        maxId: args.max_id,
      }),
  });
  add({
    name: "instagram_list_comments",
    description: "List comments on an Instagram post or Reel.",
    inputSchema: z.object({
      media_id: z.string().min(1).describe("Instagram numeric media id or shortcode."),
      count: z.number().int().min(1).max(50).optional().describe("Comments per page, 20 at most by default."),
      max_id: z.string().optional().describe("max_id from the previous page."),
    }),
    handler: (args, client) =>
      client.listComments(args.media_id, { count: args.count, maxId: args.max_id }),
  });
  add({
    name: "instagram_post_comment",
    description:
      "Post a comment or reply on an Instagram post or Reel. This changes a real account: confirm the text and target with the user first.",
    inputSchema: z.object({
      media_id: z.string().min(1).describe("Instagram numeric media id or shortcode."),
      text: z.string().min(1).max(2200).describe("Comment text."),
      reply_to_comment_id: z.string().optional().describe("Comment id to reply to, if any."),
    }),
    handler: (args, client) => client.postComment(args.media_id, args.text, args.reply_to_comment_id),
  });
  add({
    name: "instagram_delete_comment",
    description: "Delete one of the signed-in user's own comments. Confirm with the user first.",
    inputSchema: z.object({
      media_id: z.string().min(1).describe("Instagram numeric media id or shortcode."),
      comment_id: z.string().min(1).describe("Comment id."),
    }),
    handler: (args, client) => client.deleteComment(args.media_id, args.comment_id),
  });
}

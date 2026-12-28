import { z } from "zod";
import type { AddTool } from "./shared";

export function registerMessageTools(add: AddTool): void {
  add({
    name: "tiktok_list_conversations",
    description: "List the signed-in user's TikTok direct-message conversations, newest first, with the latest messages.",
    inputSchema: z.object({
      cursor: z.string().optional().describe("cursor from the previous page (default 0)."),
    }),
    handler: (args, client) => client.listConversations(args.cursor ?? "0"),
  });
  add({
    name: "tiktok_get_messages",
    description: "Read messages in a TikTok direct-message conversation, newest first.",
    inputSchema: z.object({
      conversation_id: z.string().min(1).describe("Conversation ID from tiktok_list_conversations or a message."),
      conversation_short_id: z.string().min(1).describe("Conversation short ID from the same source."),
      limit: z.number().int().min(1).max(50).optional().describe("Messages per page, 50 at most."),
      before: z.string().optional().describe("Message index to page older messages before."),
    }),
    handler: (args, client) =>
      client.getMessages(args.conversation_id, args.conversation_short_id, {
        limit: args.limit,
        before: args.before,
      }),
  });
  add({
    name: "tiktok_send_message",
    description:
      "Send a TikTok direct message to a conversation. This writes to a real chat: confirm the recipient and text with the user first.",
    inputSchema: z.object({
      conversation_id: z.string().min(1).describe("Conversation ID from tiktok_list_conversations or a message."),
      conversation_short_id: z.string().min(1).describe("Conversation short ID from the same source."),
      text: z.string().min(1).max(4000).describe("Message text."),
    }),
    handler: (args, client) => client.sendMessage(args.conversation_id, args.conversation_short_id, args.text),
  });
  add({
    name: "tiktok_mark_conversation_read",
    description: "Mark a TikTok direct-message conversation as read up to a message index.",
    inputSchema: z.object({
      conversation_id: z.string().min(1),
      conversation_short_id: z.string().min(1),
      index: z.string().min(1).describe("Message index from tiktok_get_messages."),
    }),
    handler: (args, client) =>
      client.markConversationRead(args.conversation_id, args.conversation_short_id, args.index),
  });
  add({
    name: "tiktok_react_message",
    description: "Set or remove the user's emoji reaction on a TikTok direct message. Confirm with the user first.",
    inputSchema: z.object({
      conversation_id: z.string().min(1),
      conversation_short_id: z.string().min(1),
      server_message_id: z.string().min(1).describe("serverMessageId of the message."),
      emoji: z.string().max(16).nullable().describe("Emoji to set, or null to remove the reaction."),
      index: z
        .string()
        .optional()
        .describe("Message index from tiktok_get_messages; lets the tool find older messages beyond the latest 50."),
    }),
    handler: (args, client) =>
      client.reactToMessageById(
        args.conversation_id,
        args.conversation_short_id,
        args.server_message_id,
        args.emoji,
        args.index,
      ),
  });
}

import { z } from "zod";
import type { AddTool } from "./shared";

export function registerMessageTools(add: AddTool): void {
  add({
    name: "instagram_list_conversations",
    description: "List the signed-in user's Instagram direct-message conversations, newest first.",
    inputSchema: z.object({
      limit: z.number().int().min(1).max(50).optional().describe("Conversations to return, 20 at most by default."),
      cursor: z.string().optional().describe("cursor from the previous page."),
    }),
    handler: (args, client) => client.listConversations({ limit: args.limit, cursor: args.cursor }),
  });
  add({
    name: "instagram_get_thread",
    description: "Read messages in an Instagram direct-message conversation by thread id.",
    inputSchema: z.object({
      thread_id: z.string().min(1).describe("Thread id from instagram_list_conversations."),
      limit: z.number().int().min(1).max(50).optional().describe("Messages per page, 20 at most by default."),
      cursor: z.string().optional().describe("cursor from the previous page."),
    }),
    handler: (args, client) => client.getThread(args.thread_id, { limit: args.limit, cursor: args.cursor }),
  });
  add({
    name: "instagram_send_message",
    description:
      "Send an Instagram direct message to a conversation. This writes to a real chat: confirm the recipient and text with the user first.",
    inputSchema: z.object({
      thread_id: z.string().min(1).describe("Thread id from instagram_list_conversations."),
      text: z.string().min(1).max(1000).describe("Message text."),
    }),
    handler: (args, client) => client.sendMessage(args.thread_id, args.text),
  });
}

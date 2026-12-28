import { z } from "zod";
import type { AddTool } from "./shared";

export function registerRawTools(add: AddTool): void {
  add({
    name: "tiktok_api_request",
    description:
      "Escape hatch for any TikTok web API endpoint not covered by the specific tools. Sends a request signed with the user's TikTok session (cookies + X-Dynosaur / X-Gnarly / X-Bogus) and returns the raw JSON response. " +
      'Paths are relative to https://www.tiktok.com, e.g. "/api/post/item_list/". Use the query object for all parameters, including POST actions such as likes or Studio calls. ' +
      "Confirm with the user before any method other than GET.",
    inputSchema: z.object({
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
      path: z
        .string()
        .min(1)
        .describe('API path starting with "/", e.g. "/api/comment/list/" or "/tiktok/web/project/post/v1/".'),
      query: z
        .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
        .optional()
        .describe("Query parameters as a JSON object."),
      body: z.unknown().optional().describe("Optional request body; an object is sent as JSON."),
      host: z
        .enum(["www.tiktok.com", "im-api-sg.tiktok.com", "studio.tiktok.com", "webcast.tiktok.com"])
        .optional()
        .describe("Optional TikTok host; default www.tiktok.com."),
      referer: z.string().url().optional().describe("Optional Referer header, e.g. a Studio or video page URL."),
      from_page: z.string().optional().describe("Optional from_page query hint (fyp, user, video, profile...)."),
      page: z.string().optional().describe("Optional signing page path, e.g. www.tiktok.com/tiktokstudio/content."),
      signed: z.boolean().optional().describe("Set false to send without request signatures; default true."),
    }),
    handler: (args, client) =>
      client.api(args.method, args.path, {
        query: args.query,
        body: args.body,
        host: args.host,
        referer: args.referer,
        fromPage: args.from_page,
        page: args.page,
        sign: args.signed,
      }),
  });
}

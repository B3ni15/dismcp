import { z } from "zod";
import type { AddTool } from "./shared";

export function registerRawTools(add: AddTool): void {
  add({
    name: "instagram_api_request",
    description:
      "Escape hatch for any Instagram web API endpoint not covered by the specific tools. Sends a request with the user's Instagram session cookies and web headers and returns the raw JSON response. " +
      'Paths are relative to https://www.instagram.com, e.g. "/api/v1/users/web_profile_info/". Use the query object for query parameters; an object body is sent form-urlencoded unless json is true. ' +
      "Confirm with the user before any method other than GET.",
    inputSchema: z.object({
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
      path: z
        .string()
        .min(1)
        .describe('API path starting with "/", e.g. "/api/v1/users/web_profile_info/".'),
      query: z
        .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
        .optional()
        .describe("Query parameters as a JSON object."),
      body: z.unknown().optional().describe("Optional request body; an object is sent form-urlencoded by default."),
      json: z.boolean().optional().describe("Send an object body as JSON instead of form-urlencoded."),
      host: z
        .enum(["www.instagram.com", "i.instagram.com"])
        .optional()
        .describe("Optional Instagram host; default www.instagram.com (i.instagram.com uses the mobile app headers)."),
      referer: z.string().url().optional().describe("Optional Referer header."),
    }),
    handler: (args, client) =>
      client.api(args.method, args.path, {
        query: args.query,
        body: args.body,
        json: args.json,
        host: args.host,
        referer: args.referer,
      }),
  });
}

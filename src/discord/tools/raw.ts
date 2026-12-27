import { z } from "zod";
import type { AddTool } from "./shared";

export function registerRawTools(add: AddTool): void {
  add({
    name: "discord_api_request",
    description:
      'Escape hatch for any Discord REST endpoint not covered by the specific tools. Sends a request relative to https://discord.com/api/v10 (e.g. path "/users/@me/guilds") as the authenticated user and returns the raw Discord JSON response. Use GET/POST/PUT/PATCH/DELETE only.',
    inputSchema: z.object({
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
      path: z
        .string()
        .min(1)
        .describe('API path starting with "/", relative to https://discord.com/api/v10, e.g. "/users/@me".'),
      query: z
        .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
        .optional()
        .describe("Optional query parameters as a JSON object."),
      body: z.unknown().optional().describe("Optional JSON request body."),
    }),
    handler: (args, client) =>
      client.request(args.method, args.path, {
        query: args.query,
        body: args.body,
      }),
  });
}

import { z } from "zod";
import type { AddTool } from "./shared";

export function registerRawTools(add: AddTool): void {
  add({
    name: "unifi_api_request",
    description:
      "Call any other UniFi API endpoint, including writes such as restarting a device or changing a network. " +
      "The path is relative to https://api.ui.com. For the Network API of a console use " +
      "/v1/connector/consoles/{console_id}/proxy/network/integration/v1/... " +
      "Writes change a real network: confirm with the user before any method other than GET.",
    inputSchema: z.object({
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
      path: z.string().min(1).describe('Path starting with "/v1/".'),
      query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      body: z.unknown().optional().describe("JSON request body."),
    }),
    handler: (args, client) => client.request(args.method, args.path, { query: args.query, body: args.body }),
  });
}

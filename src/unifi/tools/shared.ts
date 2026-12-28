import { z } from "zod";
import type { AddTool as AddServiceTool } from "../../mcp/service";
import type { UnifiClient } from "../client";
import { networkPath } from "../client";

export { seg } from "../../mcp/service";
export type AddTool = AddServiceTool<UnifiClient>;

export const consoleId = z.string().min(1).describe('Console ID: the "id" of an entry from unifi_list_consoles.');
export const siteId = z
  .string()
  .min(1)
  .describe("Site ID from unifi_list_sites (not from unifi_list_cloud_sites).");

export const networkPage = {
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(0).max(200).optional().describe("Items per page, 200 at most."),
  filter: z.string().optional().describe("UniFi filter expression, e.g. name.like('AP*')."),
};

export const genericBody = (description: string) =>
  z.record(z.string(), z.unknown()).describe(description);

export function sitePath(consoleIdValue: string, siteIdValue: string): string {
  return `${networkPath(consoleIdValue)}/sites/${encodeURIComponent(siteIdValue)}`;
}

import { z } from "zod";
import type { AddTool as AddServiceTool } from "../../mcp/service";
import type { DiscordClient } from "../client";

export { seg } from "../../mcp/service";
export type AddTool = AddServiceTool<DiscordClient>;

export const snowflake = (label: string) => z.string().min(1).describe(label);

export const jsonRecord = () => z.record(z.string(), z.unknown());

export function queryObject(
  entries: Record<string, string | number | boolean | undefined | null>,
): Record<string, string | number | boolean | undefined | null> {
  return entries;
}

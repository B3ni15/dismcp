import { z } from "zod";
import type { DiscordClient, DiscordResult } from "../../discord/client";

export interface AddTool {
  <Schema extends z.ZodType>(definition: {
    name: string;
    description: string;
    inputSchema: Schema;
    handler: (args: z.infer<Schema>, client: DiscordClient) => Promise<DiscordResult>;
  }): void;
}

export const snowflake = (label: string) => z.string().min(1).describe(label);

export const jsonRecord = () => z.record(z.string(), z.unknown());

export function seg(value: string): string {
  return encodeURIComponent(value);
}

export function queryObject(
  entries: Record<string, string | number | boolean | undefined | null>,
): Record<string, string | number | boolean | undefined | null> {
  return entries;
}

import { McpServer } from "@modelcontextprotocol/server";
import { loginRequiredMessage, toolError } from "../auth";
import { DiscordClient } from "../discord/client";
import { SERVER_INSTRUCTIONS, SERVER_NAME, SERVER_VERSION } from "./instructions";
import { registerAccountTools } from "./tools/account";
import { registerChannelTools } from "./tools/channels";
import { registerGuildTools } from "./tools/guilds";
import { registerMessageTools } from "./tools/messages";
import { registerModerationTools } from "./tools/moderation";
import { registerRawTools } from "./tools/raw";
import type { AddTool } from "./tools/shared";

export const TOOL_REGISTRARS = [
  registerAccountTools,
  registerGuildTools,
  registerChannelTools,
  registerMessageTools,
  registerModerationTools,
  registerRawTools,
] as const;

/**
 * Builds a fresh MCP server for a single request. The token (if any) is captured
 * only in this instance and is never persisted or logged.
 */
export function createDiscordMcpServer(token: string | null): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );

  const client = token ? new DiscordClient(token) : null;

  const registerTool = server.registerTool.bind(server) as unknown as (
    name: string,
    config: { description: string; inputSchema: unknown },
    callback: (args: unknown) => Promise<unknown>,
  ) => unknown;

  const addTool: AddTool = (definition) => {
    registerTool(
      definition.name,
      {
        description: definition.description,
        inputSchema: definition.inputSchema,
      },
      async (args: unknown) => {
        if (!token || !client) {
          return toolError(loginRequiredMessage());
        }
        try {
          const result = await definition.handler(args as never, client);
          if (!result.ok) return result.result;
          return {
            content: [{ type: "text" as const, text: JSON.stringify(result.data, null, 2) }],
          };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return toolError(`Unexpected error while calling Discord: ${message}`);
        }
      },
    );
  };

  for (const register of TOOL_REGISTRARS) {
    register(addTool);
  }

  return server;
}

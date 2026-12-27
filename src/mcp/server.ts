import { McpServer } from "@modelcontextprotocol/server";
import { SITE_URL, loginRequiredMessage, toolError } from "../auth";
import { DiscordClient } from "../discord/client";
import { discordLimiter } from "../discord/limits";
import type { Env } from "../env";
import { SERVER_INSTRUCTIONS, SERVER_VERSION } from "./instructions";
import { registerAccountTools } from "./tools/account";
import { registerChannelTools } from "./tools/channels";
import { registerGuildTools } from "./tools/guilds";
import { registerMessageTools } from "./tools/messages";
import { registerModerationTools } from "./tools/moderation";
import { registerRawTools } from "./tools/raw";
import type { AddTool } from "./tools/shared";
import { UnifiClient } from "../unifi/client";
import { UNIFI_INSTRUCTIONS, UNIFI_TOOL_REGISTRARS } from "../unifi/tools";

export const TOOL_REGISTRARS = [
  registerAccountTools,
  registerGuildTools,
  registerChannelTools,
  registerMessageTools,
  registerModerationTools,
  registerRawTools,
] as const;

interface ToolServerOptions<Client> {
  id: string;
  title: string;
  version: string;
  origin: string;
  instructions: string;
  client: Client | null;
  loginMessage: string;
  registrars: ReadonlyArray<(add: AddTool<Client>) => void>;
}

/**
 * Builds a fresh MCP server for a single request. The credential (if any) is
 * captured only in this instance and is never persisted or logged.
 */
function createToolServer<Client>(options: ToolServerOptions<Client>): McpServer {
  const { id, title, version, origin, instructions, client, loginMessage, registrars } = options;
  const server = new McpServer(
    {
      name: id,
      title,
      version,
      websiteUrl: `${origin}/#${id}`,
      icons: [
        { src: `${origin}/icons/${id}.png`, mimeType: "image/png", sizes: ["512x512"] },
        { src: `${origin}/icons/${id}.svg`, mimeType: "image/svg+xml", sizes: ["any"] },
      ],
    },
    { instructions },
  );

  const registerTool = server.registerTool.bind(server) as unknown as (
    name: string,
    config: { description: string; inputSchema: unknown },
    callback: (args: unknown) => Promise<unknown>,
  ) => unknown;

  const addTool: AddTool<Client> = (definition) => {
    registerTool(
      definition.name,
      {
        description: definition.description,
        inputSchema: definition.inputSchema,
      },
      async (args: unknown) => {
        if (!client) return toolError(loginMessage);
        try {
          const result = await definition.handler(args as never, client);
          if (!result.ok) return result.result;
          return {
            content: [{ type: "text" as const, text: JSON.stringify(result.data, null, 2) }],
          };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return toolError(`Unexpected error while calling ${title}: ${message}`);
        }
      },
    );
  };

  for (const register of registrars) register(addTool);
  return server;
}

export function createDiscordMcpServer(token: string | null, origin = SITE_URL, env: Partial<Env> = {}): McpServer {
  return createToolServer({
    id: "discord",
    title: "Discord",
    version: SERVER_VERSION,
    origin,
    instructions: SERVER_INSTRUCTIONS,
    client: token ? new DiscordClient(token, { limiter: discordLimiter(token, env) }) : null,
    loginMessage: loginRequiredMessage(),
    registrars: TOOL_REGISTRARS,
  });
}

export function createUnifiMcpServer(key: string | null, origin = SITE_URL): McpServer {
  return createToolServer({
    id: "unifi",
    title: "UniFi",
    version: SERVER_VERSION,
    origin,
    instructions: UNIFI_INSTRUCTIONS,
    client: key ? new UnifiClient(key) : null,
    loginMessage: `No UniFi API key was provided. Sign in again in the MCP client. Setup: ${SITE_URL}/#unifi`,
    registrars: UNIFI_TOOL_REGISTRARS,
  });
}

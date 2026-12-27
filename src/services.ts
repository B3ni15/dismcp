import type { McpServer } from "@modelcontextprotocol/server";
import type { Env } from "./env";
import { validateDiscordToken, type TokenValidation } from "./http";
import { createDiscordMcpServer, createUnifiMcpServer } from "./mcp/server";
import { validateUnifiKey } from "./unifi/client";

export interface Service {
  id: "discord" | "unifi";
  /** What the user signs in with, as shown in messages. */
  credential: string;
  /** Header that carries a raw credential for clients without OAuth. */
  header: string;
  validate(credential: string, fetchImpl?: typeof fetch): Promise<TokenValidation>;
  createServer(credential: string | null, origin: string, env: Partial<Env>): McpServer;
}

export const DISCORD: Service = {
  id: "discord",
  credential: "Discord token",
  header: "X-Discord-Token",
  validate: validateDiscordToken,
  createServer: createDiscordMcpServer,
};

export const UNIFI: Service = {
  id: "unifi",
  credential: "UniFi API key",
  header: "X-API-Key",
  validate: validateUnifiKey,
  createServer: createUnifiMcpServer,
};

export const SERVICES = [DISCORD, UNIFI];

/** MCP endpoints. /mcp is the original Discord address and must keep working. */
export const MCP_ENDPOINTS: Array<{ path: string; base: string; service: Service }> = [
  { path: "/mcp", base: "", service: DISCORD },
  ...SERVICES.map((service) => ({ path: `/${service.id}/mcp`, base: `/${service.id}`, service })),
];

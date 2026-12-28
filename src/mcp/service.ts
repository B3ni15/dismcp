import { McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";
import { SITE_URL, toolError, type ToolErrorResult } from "../auth";
import type { Env } from "../env";
import type { ServiceId } from "../oauth/seal";
import type { Upstream } from "../oauth/upstream";

const SERVER_VERSION = "2.1.0";

export type ToolResult = { ok: true; data: unknown } | { ok: false; result: ToolErrorResult };

export type TokenValidation = { ok: true; data: unknown } | { ok: false; status: number; error: string };

/** "invalid" ends the MCP sign-in; "unavailable" keeps it so a temporary outage cannot sign the user out. */
export type SessionCheck = "ok" | "invalid" | "unavailable";

export interface AddTool<Client> {
  <Schema extends z.ZodType>(definition: {
    name: string;
    description: string;
    inputSchema: Schema;
    handler: (args: z.infer<Schema>, client: Client) => Promise<ToolResult>;
  }): void;
}

/**
 * One MCP server. Every server is a folder with the same files: service.ts (this
 * definition), client.ts, instructions.ts, icon.ts, and tools/ with one file per group.
 */
export interface Service<Client = any> {
  id: ServiceId;
  title: string;
  /** What the user signs in with, as shown in messages. */
  credential: string;
  /** Header that carries the credential to the MCP server, and a raw one for clients without OAuth. */
  header: string;
  /** Sign-in on the platform's own page. Such a service takes no pasted or raw credential. */
  upstream?: Upstream;
  /** Checks a pasted credential. */
  validate?(credential: string, fetchImpl?: typeof fetch): Promise<TokenValidation>;
  /** Checks an already issued credential on each MCP request, so an expired upstream session signs the client out. */
  checkSession?(credential: string, fetchImpl?: typeof fetch): Promise<SessionCheck>;
  instructions: string;
  icon: string;
  tools: ReadonlyArray<(add: AddTool<Client>) => void>;
  createClient(credential: string, env: Partial<Env>): Client;
}

/** Path segment of an API address. */
export function seg(value: string): string {
  return encodeURIComponent(value);
}

/**
 * Builds a fresh MCP server for a single request. The credential (if any) is
 * captured only in this instance and is never persisted or logged.
 */
export function createServer(
  service: Service,
  credential: string | null,
  origin = SITE_URL,
  env: Partial<Env> = {},
): McpServer {
  const { id, title, instructions, icon } = service;
  const server = new McpServer(
    {
      name: id,
      title,
      version: SERVER_VERSION,
      websiteUrl: `${SITE_URL}/#${id}`,
      icons: [
        { src: icon, mimeType: "image/png", sizes: ["64x64"] },
        { src: `${origin}/icons/${id}.png`, mimeType: "image/png", sizes: ["512x512"] },
      ],
    },
    { instructions },
  );
  const client: unknown = credential ? service.createClient(credential, env) : null;

  const registerTool = server.registerTool.bind(server) as unknown as (
    name: string,
    config: { description: string; inputSchema: unknown },
    callback: (args: unknown) => Promise<unknown>,
  ) => unknown;

  const add: AddTool<unknown> = ({ name, description, inputSchema, handler }) => {
    registerTool(name, { description, inputSchema }, async (args) => {
      if (!client) return toolError(`Not signed in to ${title}. Sign in in the MCP client. Setup: ${SITE_URL}/#${id}`);
      try {
        const result = await handler(args as never, client);
        if (!result.ok) return result.result;
        return { content: [{ type: "text" as const, text: JSON.stringify(result.data, null, 2) }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return toolError(`Unexpected error while calling ${title}: ${message}`);
      }
    });
  };

  for (const register of service.tools) register(add);
  return server;
}

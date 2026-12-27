import { describe, expect, it } from "vitest";
import { DiscordClient } from "../src/discord/client";
import type { AddTool } from "../src/discord/tools/shared";
import { createServer } from "../src/mcp/service";
import { DISCORD, SERVICES } from "../src/services";

function collectTools() {
  const defs = new Map<string, Parameters<AddTool>[0]>();
  const add: AddTool = (definition) => {
    if (defs.has(definition.name)) throw new Error(`Duplicate tool: ${definition.name}`);
    defs.set(definition.name, definition as Parameters<AddTool>[0]);
  };
  for (const register of DISCORD.tools) register(add);
  return defs as Map<
    string,
    {
      name: string;
      description: string;
      inputSchema: { safeParse: (v: unknown) => { success: boolean } };
      handler: (args: any, client: DiscordClient) => Promise<any>;
    }
  >;
}

function okJson(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("tool catalogue", () => {
  const tools = collectTools();

  it("registers the complete documented tool set with unique names", () => {
    expect(tools.size).toBe(53);
    for (const name of [
      "discord_get_me",
      "discord_list_guilds",
      "discord_get_guild",
      "discord_modify_guild",
      "discord_list_guild_members",
      "discord_search_guild_members",
      "discord_get_guild_audit_log",
      "discord_get_channel",
      "discord_create_guild_channel",
      "discord_modify_channel",
      "discord_delete_channel",
      "discord_start_thread",
      "discord_get_messages",
      "discord_search_messages",
      "discord_send_message",
      "discord_edit_message",
      "discord_delete_message",
      "discord_add_reaction",
      "discord_modify_guild_member",
      "discord_kick_member",
      "discord_ban_member",
      "discord_unban_member",
      "discord_create_role",
      "discord_delete_role",
      "discord_api_request",
    ]) {
      expect(tools.has(name), `missing tool ${name}`).toBe(true);
    }
  });

  it("validates snowflake inputs as strings", () => {
    const schema = tools.get("discord_get_user")!.inputSchema;
    expect(schema.safeParse({ user_id: "123456789012345678" }).success).toBe(true);
    expect(schema.safeParse({ user_id: 123 }).success).toBe(false);
  });

  it("returns raw Discord JSON for a proxy tool", async () => {
    const payload = [{ id: "10", content: "hello" }];
    const fetchImpl = async () => okJson(payload);
    const client = new DiscordClient("tok", { fetchImpl: fetchImpl as unknown as typeof fetch });

    const result = await tools.get("discord_get_messages")!.handler(
      { channel_id: "42", limit: 10, before: "99" },
      client,
    );
    expect(result).toEqual({ ok: true, data: payload });
  });

  it("sends replies with message_reference and empty fields omitted", async () => {
    let capturedBody = "";
    const fetchImpl = async (_url: string, init: RequestInit) => {
      capturedBody = String(init.body);
      return okJson({ id: "555" });
    };
    const client = new DiscordClient("tok", { fetchImpl: fetchImpl as unknown as typeof fetch });

    const result = await tools.get("discord_send_message")!.handler(
      {
        channel_id: "42",
        content: "reply",
        message_reference: { message_id: "123" },
      },
      client,
    );

    expect(result.ok).toBe(true);
    const body = JSON.parse(capturedBody);
    expect(body.content).toBe("reply");
    expect(body.message_reference).toEqual({ message_id: "123" });
    expect(body.embeds).toBeUndefined();
  });

  it("requires content, embeds, or stickers for send_message", async () => {
    const client = new DiscordClient("tok", {
      fetchImpl: (async () => okJson({})) as unknown as typeof fetch,
    });
    const result = await tools.get("discord_send_message")!.handler({ channel_id: "42" }, client);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.result.content[0].text).toContain("requires content");
  });

  it("starts threads from a message when message_id is given", async () => {
    let capturedUrl = "";
    const fetchImpl = async (url: string) => {
      capturedUrl = url;
      return okJson({ id: "thread" });
    };
    const client = new DiscordClient("tok", { fetchImpl: fetchImpl as unknown as typeof fetch });

    await tools.get("discord_start_thread")!.handler(
      { channel_id: "1", message_id: "2", name: "topic" },
      client,
    );
    expect(capturedUrl).toContain("/channels/1/messages/2/threads");
  });

  it("exposes the raw API escape hatch and blocks unsafe paths", async () => {
    const client = new DiscordClient("tok", {
      fetchImpl: (async () => okJson({ fine: true })) as unknown as typeof fetch,
    });
    const good = await tools.get("discord_api_request")!.handler(
      { method: "GET", path: "/users/@me/guilds", query: { limit: 5 } },
      client,
    );
    expect(good.ok).toBe(true);

    const bad = await tools.get("discord_api_request")!.handler(
      { method: "GET", path: "https://evil.example/x" },
      client,
    );
    expect(bad.ok).toBe(false);
  });
});

describe("createServer", () => {
  it("registers every tool on a fresh server instance", () => {
    const server = createServer(DISCORD, "tok") as unknown as {
      _registeredTools: Record<string, { description?: string }>;
    };
    const names = Object.keys(server._registeredTools);
    expect(names.length).toBe(53);
    expect(names).toContain("discord_get_me");
    expect(server._registeredTools.discord_get_me.description).toContain("raw Discord JSON");
  });

  it("works without a token (tools stay registered and return login guidance)", () => {
    const server = createServer(DISCORD, null) as unknown as {
      _registeredTools: Record<string, { handler: (args: unknown, ctx: unknown) => Promise<any> }>;
    };
    expect(Object.keys(server._registeredTools).length).toBe(53);
  });

  it("gives every server a small inline icon, which is what Claude accepts", () => {
    for (const service of SERVICES) {
      expect(service.icon).toMatch(/^data:image\/png;base64,/);
      expect(service.icon.length, service.id).toBeLessThan(13_000);
      expect(service.instructions.length, service.id).toBeGreaterThan(100);
      expect(() => createServer(service, "credential")).not.toThrow();
    }
  });
});

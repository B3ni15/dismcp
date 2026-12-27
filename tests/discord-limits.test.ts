import { describe, expect, it, vi } from "vitest";
import { DiscordClient } from "../src/discord/client";
import { discordLimiter } from "../src/discord/limits";

function counter(limit: number) {
  const counts = new Map<string, number>();
  return {
    counts,
    limit: async ({ key }: RateLimitOptions) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= limit };
    },
  };
}

function setup(calls: number, writes: number) {
  const env = { DISCORD_CALLS: counter(calls), DISCORD_WRITES: counter(writes) };
  const fetchImpl = vi.fn(async () => Response.json({ id: "1" }));
  const client = (token: string) =>
    new DiscordClient(token, { limiter: discordLimiter(token, env), fetchImpl: fetchImpl as unknown as typeof fetch });
  return { env, fetchImpl, client };
}

describe("Discord spam limit", () => {
  it("stops writes before they reach Discord, but still allows reads", async () => {
    const { client, fetchImpl } = setup(10, 2);
    const send = () => client("a").request("POST", "/channels/1/messages", { body: { content: "x" } });
    expect((await send()).ok).toBe(true);
    expect((await send()).ok).toBe(true);
    const third = await send();
    if (third.ok) throw new Error("expected the limit");
    expect(third.result.content[0]!.text).toContain("Not sent");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect((await client("a").request("GET", "/users/@me")).ok).toBe(true);
  });

  it("limits reads too, separately for each account", async () => {
    const { client } = setup(1, 1);
    expect((await client("a").request("GET", "/users/@me")).ok).toBe(true);
    expect((await client("a").request("GET", "/users/@me")).ok).toBe(false);
    expect((await client("b").request("GET", "/users/@me")).ok).toBe(true);
  });

  it("never uses the token itself as the key", async () => {
    const { client, env } = setup(5, 5);
    await client("secret-token").request("PUT", "/guilds/1/bans/2");
    expect([...env.DISCORD_CALLS.counts.keys(), ...env.DISCORD_WRITES.counts.keys()].join()).not.toContain("secret-token");
  });

  it("allows everything when the limits are not configured", async () => {
    expect(await discordLimiter("a", {})("write")).toBe(true);
  });
});

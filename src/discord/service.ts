import type { Service } from "../mcp/service";
import { DiscordClient, validateDiscordToken } from "./client";
import { ICON } from "./icon";
import { INSTRUCTIONS } from "./instructions";
import { discordLimiter } from "./limits";
import { registerAccountTools } from "./tools/account";
import { registerChannelTools } from "./tools/channels";
import { registerGuildTools } from "./tools/guilds";
import { registerMessageTools } from "./tools/messages";
import { registerModerationTools } from "./tools/moderation";
import { registerRawTools } from "./tools/raw";

export const DISCORD: Service<DiscordClient> = {
  id: "discord",
  title: "Discord",
  credential: "Discord token",
  header: "X-Discord-Token",
  validate: validateDiscordToken,
  instructions: INSTRUCTIONS,
  icon: ICON,
  tools: [
    registerAccountTools,
    registerGuildTools,
    registerChannelTools,
    registerMessageTools,
    registerModerationTools,
    registerRawTools,
  ],
  createClient: (token, env) => new DiscordClient(token, { limiter: discordLimiter(token, env) }),
};

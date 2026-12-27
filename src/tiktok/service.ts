import type { Service } from "../mcp/service";
import { TiktokClient } from "./client";
import { ICON } from "./icon";
import { INSTRUCTIONS } from "./instructions";
import { TIKTOK_LOGIN } from "./login";
import { registerDraftTools } from "./tools/drafts";
import { registerProfileTools } from "./tools/profile";
import { registerVideoTools } from "./tools/videos";

export const TIKTOK: Service<TiktokClient> = {
  id: "tiktok",
  title: "TikTok",
  credential: "TikTok sign-in",
  header: "X-TikTok-Token",
  upstream: TIKTOK_LOGIN,
  instructions: INSTRUCTIONS,
  icon: ICON,
  tools: [registerProfileTools, registerVideoTools, registerDraftTools],
  createClient: (token) => new TiktokClient(token),
};

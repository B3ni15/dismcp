import type { Service } from "../mcp/service";
import { TiktokClient } from "./client";
import { ICON } from "./icon";
import { INSTRUCTIONS } from "./instructions";
import { TIKTOK_LOGIN, checkTiktokSession, validateTiktokCredential } from "./login";
import { registerMessageTools } from "./tools/messages";
import { registerProfileTools } from "./tools/profile";
import { registerRawTools } from "./tools/raw";
import { registerSocialTools } from "./tools/social";
import { registerStudioTools } from "./tools/studio";
import { registerVideoTools } from "./tools/videos";

export const TIKTOK: Service<TiktokClient> = {
  id: "tiktok",
  title: "TikTok",
  credential: "TikTok sign-in",
  header: "X-TikTok-Token",
  upstream: TIKTOK_LOGIN,
  validate: validateTiktokCredential,
  checkSession: checkTiktokSession,
  instructions: INSTRUCTIONS,
  icon: ICON,
  tools: [
    registerProfileTools,
    registerVideoTools,
    registerSocialTools,
    registerMessageTools,
    registerStudioTools,
    registerRawTools,
  ],
  createClient: (token) => new TiktokClient(token),
};

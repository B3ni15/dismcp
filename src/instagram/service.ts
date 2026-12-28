import type { Service } from "../mcp/service";
import { InstagramClient } from "./client";
import { ICON } from "./icon";
import { INSTRUCTIONS } from "./instructions";
import { INSTAGRAM_LOGIN, checkInstagramSession, validateInstagramCredential } from "./login";
import { registerMediaTools } from "./tools/media";
import { registerMessageTools } from "./tools/messages";
import { registerProfileTools } from "./tools/profile";
import { registerRawTools } from "./tools/raw";
import { registerSocialTools } from "./tools/social";

export const INSTAGRAM: Service<InstagramClient> = {
  id: "instagram",
  title: "Instagram",
  credential: "Instagram sign-in",
  header: "X-Instagram-Token",
  upstream: INSTAGRAM_LOGIN,
  validate: validateInstagramCredential,
  checkSession: checkInstagramSession,
  instructions: INSTRUCTIONS,
  icon: ICON,
  tools: [
    registerProfileTools,
    registerMediaTools,
    registerSocialTools,
    registerMessageTools,
    registerRawTools,
  ],
  createClient: (token) => new InstagramClient(token),
};

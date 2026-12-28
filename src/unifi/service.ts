import type { Service } from "../mcp/service";
import { UnifiClient, validateUnifiKey } from "./client";
import { ICON } from "./icon";
import { INSTRUCTIONS } from "./instructions";
import { registerCloudTools } from "./tools/cloud";
import { registerFirewallTools } from "./tools/firewall";
import { registerHotspotTools } from "./tools/hotspot";
import { registerNetworkTools } from "./tools/network";
import { registerRawTools } from "./tools/raw";

export const UNIFI: Service<UnifiClient> = {
  id: "unifi",
  title: "UniFi",
  credential: "UniFi API key",
  header: "X-API-Key",
  validate: validateUnifiKey,
  instructions: INSTRUCTIONS,
  icon: ICON,
  tools: [
    registerCloudTools,
    registerNetworkTools,
    registerFirewallTools,
    registerHotspotTools,
    registerRawTools,
  ],
  createClient: (key) => new UnifiClient(key),
};

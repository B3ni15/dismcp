import { DISCORD } from "./discord/service";
import { INSTAGRAM } from "./instagram/service";
import type { Service } from "./mcp/service";
import { TIKTOK } from "./tiktok/service";
import { UNIFI } from "./unifi/service";

export { DISCORD, INSTAGRAM, TIKTOK, UNIFI };

export const SERVICES: Service[] = [DISCORD, UNIFI, TIKTOK, INSTAGRAM];

export interface Endpoint {
  path: string;
  /** Path of the OAuth issuer. */
  base: string;
  service: Service;
}

/**
 * discord.mcp.example.com belongs to Discord alone. Clients such as Claude show the favicon of the
 * domain, so each server needs its own to be recognisable.
 */
export function serviceForHost(hostname: string): Service | undefined {
  const label = hostname.split(".")[0];
  return SERVICES.find((service) => service.id === label);
}

/** On the shared domain /mcp is the original Discord address and must keep working. */
const SHARED_ENDPOINTS: Endpoint[] = [
  { path: "/mcp", base: "", service: DISCORD },
  ...SERVICES.map((service) => ({ path: `/${service.id}/mcp`, base: `/${service.id}`, service })),
];

export function endpointsFor(hostname: string): Endpoint[] {
  const service = serviceForHost(hostname);
  return service ? [{ path: "/mcp", base: "", service }] : SHARED_ENDPOINTS;
}

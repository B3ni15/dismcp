import { z } from "zod";
import type { AddTool as AddServiceTool } from "../../mcp/service";
import type { UnifiClient } from "../client";

export { seg } from "../../mcp/service";
export type AddTool = AddServiceTool<UnifiClient>;

export const consoleId = z.string().min(1).describe('Console ID: the "id" of an entry from unifi_list_consoles.');

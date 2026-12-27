export const INSTRUCTIONS = `This server is a stateless proxy to the official UniFi API (api.ui.com). It acts with the UniFi API key the user signed in with.

HOW TO USE
- Call unifi_list_consoles first. Then unifi_list_sites with a console_id gives the site_id that the device, client, network, WiFi and firewall tools need.
- Every tool returns UniFi's raw JSON. Network lists use offset and limit; cloud lists use page_size and next_token.
- For anything without its own tool, use unifi_api_request.
- Writes change a real network and can cut it off. Confirm them with the user first.

ERRORS
- HTTP 401: the key is invalid or expired. Tell the user to sign in again in their MCP client.
- HTTP 403: the key does not cover that console or application.
- Network tools need console firmware 5.0.3 or newer and an online console.`;

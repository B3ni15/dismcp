export const INSTRUCTIONS = `This server is a stateless proxy to the official UniFi API (api.ui.com). It acts with the UniFi API key the user signed in with.

HOW TO USE
- Call unifi_list_consoles first. Then unifi_list_sites with a console_id gives the site_id that the device, client, network, WiFi, firewall, ACL, DNS, hotspot and switching tools need.
- Every tool returns UniFi's raw JSON. Lists use offset/limit (or page_size/next_token on Site Manager); filters are UniFi filter expressions like name.like('AP*').
- Device and client actions, firewall/ACL/DNS/traffic rules, network and WiFi CRUD, hotspot vouchers and guest access really change the network. Confirm them with the user first.
- For anything without its own tool, use unifi_api_request.

ERRORS
- HTTP 401: the key is invalid, expired or revoked, so the user is signed out. Tell the user to sign in again in their MCP client.
- HTTP 403: the key does not cover that console or application.
- Network tools need console firmware 5.0.3 or newer and an online console.`;

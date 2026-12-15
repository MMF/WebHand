/** Messages between the native host (MCP bridge) and the extension. */
export type BridgeRequest =
  | { id: number; method: 'tools/list' }
  | { id: number; method: 'tools/call'; params: { name: string; arguments?: Record<string, unknown> } };

export interface BridgeTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface BridgeCallResult {
  text: string;
  image?: { data: string; mimeType: string };
  isError: boolean;
}

export type BridgeResponse = { id: number; result: BridgeTool[] | BridgeCallResult } | { id: number; error: string };

export const BRIDGE_HOST = 'com.localpilot.bridge';
export const BRIDGE_STATUS_KEY = 'mcp/status';

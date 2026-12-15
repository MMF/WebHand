// Shared helpers for the LocalPilot MCP bridge (no dependencies).
import os from 'node:os';
import path from 'node:path';

export const HOST_NAME = 'com.localpilot.bridge';

/** Where the native host listens and the MCP server connects (a private Unix socket). */
export function socketPath() {
  if (process.env.LOCALPILOT_BRIDGE_SOCK) return process.env.LOCALPILOT_BRIDGE_SOCK;
  if (process.platform === 'win32') return `\\\\.\\pipe\\localpilot-bridge-${os.userInfo().username}`;
  return path.join(os.homedir(), '.localpilot', 'bridge.sock');
}

/** Chrome native messaging: 4-byte little-endian length + UTF-8 JSON. */
export function encodeNative(msg) {
  const body = Buffer.from(JSON.stringify(msg), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

/** Returns a push(chunk) function that calls onMessage for every complete native message. */
export function nativeDecoder(onMessage) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0);
      if (buf.length < 4 + len) break;
      const body = buf.subarray(4, 4 + len).toString('utf8');
      buf = buf.subarray(4 + len);
      try {
        onMessage(JSON.parse(body));
      } catch {
        /* ignore malformed */
      }
    }
  };
}

/** Newline-delimited JSON (MCP stdio and the socket). */
export function lineDecoder(onMessage) {
  let buf = '';
  return (chunk) => {
    buf += chunk.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        onMessage(JSON.parse(line));
      } catch {
        /* ignore malformed */
      }
    }
  };
}

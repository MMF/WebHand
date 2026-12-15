#!/usr/bin/env node
// LocalPilot native messaging host. Chrome starts it when "MCP bridge" is on in LocalPilot's
// options. It relays requests from MCP servers (mcp/server.mjs, connected over a private
// Unix socket) to the extension, and the answers back. Nothing leaves this machine.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { encodeNative, lineDecoder, nativeDecoder, socketPath } from './lib.mjs';

const SOCK = socketPath();
let nextId = 1;
/** host id -> { socket, id } of the MCP server request. */
const pending = new Map();

const toChrome = (msg) => process.stdout.write(encodeNative(msg));

process.stdin.on(
  'data',
  nativeDecoder((msg) => {
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (!p.socket.destroyed) p.socket.write(`${JSON.stringify({ ...msg, id: p.id })}\n`);
  }),
);

function cleanup() {
  if (process.platform !== 'win32') fs.rmSync(SOCK, { force: true });
}
// Chrome closed the port (bridge turned off, or the browser quit).
process.stdin.on('end', () => {
  cleanup();
  process.exit(0);
});
process.on('SIGTERM', () => {
  cleanup();
  process.exit(0);
});

if (process.platform !== 'win32') {
  fs.mkdirSync(path.dirname(SOCK), { recursive: true, mode: 0o700 });
  fs.rmSync(SOCK, { force: true });
}
const server = net.createServer((socket) => {
  socket.on(
    'data',
    lineDecoder((req) => {
      if (typeof req.id !== 'number' || (req.method !== 'tools/list' && req.method !== 'tools/call')) return;
      const id = nextId++;
      pending.set(id, { socket, id: req.id });
      toChrome({ id, method: req.method, ...(req.params ? { params: req.params } : {}) });
    }),
  );
  socket.on('close', () => {
    for (const [k, v] of pending) if (v.socket === socket) pending.delete(k);
  });
  socket.on('error', () => {});
});
server.listen(SOCK, () => {
  // Only this user may connect.
  if (process.platform !== 'win32') fs.chmodSync(SOCK, 0o600);
});

/** Phase 7: the MCP bridge, end to end: MCP client → server.mjs → native host (started by Chromium) → extension tools. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFixtures } from './fixtures-server';
import { expect, test } from './extension';

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-mcp-profile-'));
const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lp-sock-')), 'b.sock');
const { id } = JSON.parse(fs.readFileSync('extension-key.json', 'utf8')) as { id: string };
// What `npm run mcp:install` does, but into this test profile and with a private socket.
const launcher = path.join(profile, 'host.sh');
fs.writeFileSync(launcher, `#!/bin/sh\nLOCALPILOT_BRIDGE_SOCK="${sock}" exec "${process.execPath}" "${path.resolve('mcp/host.mjs')}" "$@"\n`, { mode: 0o755 });
fs.mkdirSync(path.join(profile, 'NativeMessagingHosts'), { recursive: true });
fs.writeFileSync(
  path.join(profile, 'NativeMessagingHosts', 'com.localpilot.bridge.json'),
  JSON.stringify({ name: 'com.localpilot.bridge', description: 'test', path: launcher, type: 'stdio', allowed_origins: [`chrome-extension://${id}/`] }),
);

test.use({ userDataDir: profile });
test.skip(process.platform === 'win32', 'Unix socket + shell launcher');

let fixtures: { url: string; close: () => Promise<void> };
test.beforeAll(async () => {
  fixtures = await startFixtures();
});
test.afterAll(async () => {
  await fixtures.close();
  fs.rmSync(profile, { recursive: true, force: true });
});

function mcpClient() {
  const proc: ChildProcessWithoutNullStreams = spawn(process.execPath, ['mcp/server.mjs'], { env: { ...process.env, LOCALPILOT_BRIDGE_SOCK: sock } });
  const out = new Map<number, { result?: Record<string, unknown>; error?: { message: string } }>();
  let buf = '';
  proc.stdout.on('data', (c: Buffer) => {
    buf += c.toString();
    for (let i; (i = buf.indexOf('\n')) >= 0; ) {
      const m = JSON.parse(buf.slice(0, i)) as { id: number; result?: Record<string, unknown>; error?: { message: string } };
      buf = buf.slice(i + 1);
      out.set(m.id, m);
    }
  });
  let n = 0;
  return {
    proc,
    async rpc(method: string, params?: unknown) {
      const id = ++n;
      proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      await expect.poll(() => out.has(id), { timeout: 30_000 }).toBe(true);
      return out.get(id)!;
    },
  };
}

test('an MCP client lists LocalPilot tools and drives a page through the extension', async ({ context, worker }) => {
  await worker.evaluate(async () => {
    const { settings } = (await chrome.storage.local.get('settings')) as { settings?: Record<string, unknown> };
    await chrome.storage.local.set({ settings: { ...(settings ?? {}), mcpBridge: true }, sitePermissions: { '127.0.0.1': 'auto' } });
  });
  await expect.poll(() => fs.existsSync(sock), { timeout: 15_000 }).toBe(true);
  const page = await context.newPage();
  await page.goto(`${fixtures.url}/forms.html`);
  await page.bringToFront();

  const mcp = mcpClient();
  try {
    expect((await mcp.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result).toMatchObject({ serverInfo: { name: 'localpilot' } });
    const list = (await mcp.rpc('tools/list')).result as { tools: { name: string; inputSchema: { type: string } }[] };
    const names = list.tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['read_page', 'click', 'type', 'navigate', 'screenshot', 'extract_table', 'read_console']));
    for (const n of ['ask_user', 'done', 'update_plan', 'run_js']) expect(names).not.toContain(n);
    expect(list.tools.every((t) => t.inputSchema.type === 'object')).toBe(true);

    const read = (await mcp.rpc('tools/call', { name: 'read_page', arguments: {} })).result as { content: { text: string }[]; isError: boolean };
    expect(read.isError).toBe(false);
    expect(read.content[0]!.text).toContain('textbox "Full name"');
    const ref = /\[(\d+)\] textbox "Full name"/.exec(read.content[0]!.text)![1]!;

    const typed = (await mcp.rpc('tools/call', { name: 'type', arguments: { ref: Number(ref), text: 'Grace Hopper', clear: true } })).result as { isError: boolean };
    expect(typed.isError).toBe(false);
    await expect(page.getByLabel('Full name')).toHaveValue('Grace Hopper');

    const shot = (await mcp.rpc('tools/call', { name: 'screenshot', arguments: {} })).result as { content: { type: string; mimeType?: string }[] };
    expect(shot.content.some((c) => c.type === 'image' && c.mimeType === 'image/jpeg')).toBe(true);

    const bad = (await mcp.rpc('tools/call', { name: 'run_js', arguments: { code: '1' } })).result as { isError: boolean; content: { text: string }[] };
    expect(bad.isError).toBe(true);
    expect(bad.content[0]!.text).toContain('Unknown or disabled tool');

    // Turning the bridge off disconnects: the client gets a clear error.
    await worker.evaluate(async () => {
      const { settings } = (await chrome.storage.local.get('settings')) as { settings: Record<string, unknown> };
      await chrome.storage.local.set({ settings: { ...settings, mcpBridge: false } });
    });
    await expect.poll(() => fs.existsSync(sock), { timeout: 10_000 }).toBe(false);
    const off = (await mcp.rpc('tools/call', { name: 'read_page', arguments: {} })).result as { isError: boolean; content: { text: string }[] };
    expect(off.isError).toBe(true);
    expect(off.content[0]!.text).toMatch(/not connected|disconnected/);
  } finally {
    mcp.proc.kill();
  }
});

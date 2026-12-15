import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { consoleEntry } from '../../src/background/cdp';
import { toCsv, toObjects } from '../../src/tools/extractTable';
import { TOOLS, OPT_IN_TOOLS, ACTION_TOOLS } from '../../src/tools/registry';

describe('extract_table helpers', () => {
  it('writes RFC 4180 CSV', () => {
    expect(toCsv([['Name', 'Note'], ['Ada', 'says "hi", twice'], ['Bob', 'line\nbreak']])).toBe('Name,Note\nAda,"says ""hi"", twice"\nBob,"line\nbreak"');
  });
  it('keys rows by header, with blank and duplicate names fixed', () => {
    expect(toObjects([['Name', '', 'Name'], ['Ada', '1', 'x']])).toEqual([{ Name: 'Ada', 'column 2': '1', 'Name (2)': 'x' }]);
  });
});

describe('console capture', () => {
  it('reads console API calls with level and location', () => {
    const e = consoleEntry('Runtime.consoleAPICalled', {
      type: 'warning',
      args: [{ type: 'string', value: 'Low disk' }, { type: 'number', value: 3 }],
      stackTrace: { callFrames: [{ url: 'https://x.test/app.js', lineNumber: 9 }] },
    });
    expect(e).toMatchObject({ level: 'warning', text: 'Low disk 3', source: 'console', url: 'https://x.test/app.js', line: 10 });
  });
  it('reads uncaught exceptions as errors', () => {
    const e = consoleEntry('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught', exception: { description: 'TypeError: x is undefined' }, url: 'a.js', lineNumber: 0 } });
    expect(e).toMatchObject({ level: 'error', source: 'exception', text: 'TypeError: x is undefined' });
  });
  it('reads browser log entries (failed loads)', () => {
    expect(consoleEntry('Log.entryAdded', { entry: { level: 'error', source: 'network', text: 'Failed to load resource: 404' } })).toMatchObject({ level: 'error', source: 'network' });
  });
});

describe('phase 7 tools', () => {
  it('run_js is opt-in and follows the mode of the site; download always asks', async () => {
    expect(OPT_IN_TOOLS.has('run_js')).toBe(true);
    const runJs = TOOLS.find((t) => t.name === 'run_js');
    const download = TOOLS.find((t) => t.name === 'download');
    expect(runJs && ACTION_TOOLS.includes(runJs)).toBe(true);
    const ctx = {} as never;
    const r1 = typeof runJs?.requiresApproval === 'function' ? await runJs.requiresApproval({ code: 'return 1' } as never, ctx) : null;
    const r2 = typeof download?.requiresApproval === 'function' ? await download.requiresApproval({ filename: 'a.csv', content: 'x' } as never, ctx) : null;
    expect(r1).toMatchObject({ reason: 'run-js', level: 'change' });
    expect(r1?.summary).toContain('return 1');
    expect(r2).toMatchObject({ reason: 'download', level: 'sensitive' });
  });
  it('every tool schema is an object schema and names are unique', () => {
    const names = TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of ['read_console', 'read_network', 'extract_table', 'download', 'run_js', 'resize_window', 'record_gif']) expect(names).toContain(n);
  });
});

// ── MCP bridge: MCP client ⇄ server.mjs ⇄ (socket) ⇄ host.mjs ⇄ (native messaging) ⇄ fake Chrome ──
describe('MCP bridge', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-mcp-'));
  const env = { ...process.env, WEBHAND_BRIDGE_SOCK: path.join(dir, 'b.sock') };
  const procs: ChildProcess[] = [];
  afterAll(() => {
    for (const p of procs) p.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const frame = (msg: unknown) => {
    const body = Buffer.from(JSON.stringify(msg));
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length);
    return Buffer.concat([head, body]);
  };

  it('relays tools/list and tools/call, and reports when WebHand is not connected', async () => {
    // Server first, with no host: a clear "not connected" error.
    const server = spawn(process.execPath, ['mcp/server.mjs'], { env });
    procs.push(server);
    const out: Record<number, { result?: unknown; error?: { message: string } }> = {};
    let buf = '';
    server.stdout.on('data', (c: Buffer) => {
      buf += c.toString();
      for (let i; (i = buf.indexOf('\n')) >= 0; ) {
        const m = JSON.parse(buf.slice(0, i)) as { id: number; result?: Record<string, unknown>; error?: { message: string } };
        buf = buf.slice(i + 1);
        out[m.id] = m;
      }
    });
    const rpc = async (id: number, method: string, params?: unknown) => {
      server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      for (let i = 0; i < 100 && !out[id]; i++) await new Promise((r) => setTimeout(r, 50));
      return out[id];
    };
    const init = await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    expect(init?.result).toMatchObject({ serverInfo: { name: 'webhand' }, capabilities: { tools: {} } });
    expect((await rpc(2, 'tools/list'))?.error?.message).toMatch(/not connected/);

    // Now "Chrome" starts the host; it answers like the extension.
    const host = spawn(process.execPath, ['mcp/host.mjs'], { env });
    procs.push(host);
    let hbuf = Buffer.alloc(0);
    host.stdout.on('data', (c: Buffer) => {
      hbuf = Buffer.concat([hbuf, c]);
      while (hbuf.length >= 4 && hbuf.length >= 4 + hbuf.readUInt32LE(0)) {
        const len = hbuf.readUInt32LE(0);
        const req = JSON.parse(hbuf.subarray(4, 4 + len).toString()) as { id: number; method: string; params?: { name: string; arguments: { url: string } } };
        hbuf = hbuf.subarray(4 + len);
        const result =
          req.method === 'tools/list'
            ? [{ name: 'navigate', description: 'Go to a URL', inputSchema: { type: 'object' } }]
            : { text: `went to ${req.params?.arguments.url}`, isError: false, image: { data: 'AAAA', mimeType: 'image/jpeg' } };
        host.stdin.write(frame({ id: req.id, result }));
      }
    });
    for (let i = 0; i < 50 && !fs.existsSync(env.WEBHAND_BRIDGE_SOCK); i++) await new Promise((r) => setTimeout(r, 50));
    expect((fs.statSync(env.WEBHAND_BRIDGE_SOCK).mode & 0o777).toString(8)).toBe('600');

    expect((await rpc(3, 'tools/list'))?.result).toEqual({ tools: [{ name: 'navigate', description: 'Go to a URL', inputSchema: { type: 'object' } }] });
    expect((await rpc(4, 'tools/call', { name: 'navigate', arguments: { url: 'https://example.com' } }))?.result).toEqual({
      content: [
        { type: 'text', text: 'went to https://example.com' },
        { type: 'image', data: 'AAAA', mimeType: 'image/jpeg' },
      ],
      isError: false,
    });

    // Chrome closes the port: the host exits and removes its socket.
    host.stdin.end();
    for (let i = 0; i < 50 && fs.existsSync(env.WEBHAND_BRIDGE_SOCK); i++) await new Promise((r) => setTimeout(r, 50));
    expect(fs.existsSync(env.WEBHAND_BRIDGE_SOCK)).toBe(false);
  }, 20_000);

  it('install writes a host manifest for the pinned extension id and a launcher', async () => {
    const target = path.join(dir, 'NativeMessagingHosts');
    const home = path.join(dir, 'home');
    await new Promise<void>((resolve, reject) => {
      const p = spawn(process.execPath, ['mcp/install.mjs', '--dir', target], { env: { ...env, HOME: home } });
      p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))));
    });
    const m = JSON.parse(fs.readFileSync(path.join(target, 'com.webhand.bridge.json'), 'utf8')) as { allowed_origins: string[]; path: string; type: string };
    const { id } = JSON.parse(fs.readFileSync('extension-key.json', 'utf8')) as { id: string };
    expect(m.allowed_origins).toEqual([`chrome-extension://${id}/`]);
    expect(m.type).toBe('stdio');
    expect(fs.readFileSync(m.path, 'utf8')).toContain('mcp/host.mjs');
  });
});

describe('store manifest', () => {
  it('history, bookmarks and native messaging are optional (asked for when turned on)', async () => {
    delete process.env.WEBHAND_E2E;
    const { default: manifest, OPTIONAL_PERMISSIONS } = await import('../../manifest.config');
    const m = await (typeof manifest === 'function' ? (manifest as (env: { mode: string; command: string }) => Promise<chrome.runtime.ManifestV3>)({ mode: 'production', command: 'build' }) : manifest);
    expect(m.optional_permissions).toEqual(OPTIONAL_PERMISSIONS);
    for (const p of OPTIONAL_PERMISSIONS) expect(m.permissions).not.toContain(p);
    expect(m.description!.length).toBeLessThanOrEqual(132);
  });
});

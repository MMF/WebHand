/**
 * MCP bridge, extension side. When enabled in settings, WebHand connects to its native
 * messaging host (mcp/host.mjs), which relays tool calls from the MCP server (mcp/server.mjs)
 * used by Claude Code or any other MCP client. Calls run WebHand's own tools in their own
 * agent session (tab group, glow, site permissions). Anything that needs approval asks with
 * a Chrome notification (Approve / Deny); closing it or waiting 2 minutes denies.
 */
import { resolveContext } from '../agent/autoContext';
import { AgentTabSet } from '../agent/agentTabs';
import { createProvider } from '../providers';
import { toLPError } from '../shared/errors';
import { getSiteMode, siteKey } from '../shared/permissions';
import { CURSOR_MS, getSettings, onSettingsChanged, type Settings } from '../shared/settings';
import { validateArgs } from '../shared/validate';
import { ACTION_TOOLS, OPT_IN_TOOLS, TOOLS } from '../tools/registry';
import type { Tool, ToolContext } from '../tools/types';
import { BRIDGE_HOST, BRIDGE_STATUS_KEY, type BridgeCallResult, type BridgeRequest, type BridgeResponse, type BridgeTool } from '../shared/bridgeProtocol';
import { activeTab } from './page';

/** Task-only tools make no sense for an external client. */
const NOT_EXPOSED = new Set(['ask_user', 'update_plan', 'done', 'notes', 'record_gif']);

let port: chrome.runtime.Port | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;
let session: { tabs: AgentTabSet; idle?: ReturnType<typeof setTimeout>; abort: AbortController } | null = null;

const setStatus = (status: string) => chrome.storage.session.set({ [BRIDGE_STATUS_KEY]: status }).catch(() => {});

function exposed(settings: Settings): Tool[] {
  return TOOLS.filter((t) => !NOT_EXPOSED.has(t.name) && (settings.allowRunJs || !OPT_IN_TOOLS.has(t.name)));
}

async function sync(settings?: Settings): Promise<void> {
  const s = settings ?? (await getSettings());
  clearTimeout(retry);
  if (!s.mcpBridge) {
    port?.disconnect();
    port = null;
    await endSession();
    await setStatus('off');
    return;
  }
  if (port) return;
  if (!(await chrome.permissions.contains({ permissions: ['nativeMessaging'] }))) {
    await setStatus('needs permission: turn the bridge off and on again in settings');
    return;
  }
  try {
    port = chrome.runtime.connectNative(BRIDGE_HOST);
  } catch (err) {
    await setStatus(`could not start the native host: ${toLPError(err).message}`);
    return;
  }
  await setStatus('connected: MCP clients can use WebHand');
  port.onMessage.addListener((msg: BridgeRequest) => void handle(msg));
  port.onDisconnect.addListener(() => {
    const why = chrome.runtime.lastError?.message ?? 'the native host exited';
    port = null;
    void setStatus(/not found/i.test(why) ? 'native host not installed: run "npm run mcp:install" in the WebHand folder, then turn this off and on' : `disconnected (${why}); retrying…`);
    if (!/not found|forbidden/i.test(why)) retry = setTimeout(() => void sync(), 10_000);
  });
}

function reply(r: BridgeResponse): void {
  try {
    port?.postMessage(r);
  } catch {
    /* host gone */
  }
}

async function handle(msg: BridgeRequest): Promise<void> {
  const settings = await getSettings();
  if (msg.method === 'tools/list') {
    const list: BridgeTool[] = exposed(settings).map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema as unknown as Record<string, unknown> }));
    return reply({ id: msg.id, result: list });
  }
  if (msg.method === 'tools/call') {
    const result = await call(msg.params.name, msg.params.arguments ?? {}, settings).catch((err: unknown): BridgeCallResult => ({ text: toLPError(err).message, isError: true }));
    return reply({ id: msg.id, result });
  }
  reply({ id: (msg as { id: number }).id, error: 'Unknown method' });
}

async function ensureSession(settings: Settings): Promise<NonNullable<typeof session>> {
  if (session) {
    clearTimeout(session.idle);
    // The tab may have been closed since.
    const ok = await chrome.tabs.get(session.tabs.current).then(() => true, () => false);
    if (ok) return session;
    await endSession();
  }
  const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
  const tab = await activeTab(win.id ?? chrome.windows.WINDOW_ID_CURRENT);
  const abort = new AbortController();
  session = {
    abort,
    tabs: new AgentTabSet(tab.id, {
      maxWidth: settings.screenshotMaxWidth,
      task: { id: `mcp-${crypto.randomUUID()}`, title: 'MCP client' },
      driver: { outlineChars: settings.pageContextChars * 2, signal: abort.signal, cursor: { enabled: settings.showCursor, ms: CURSOR_MS[settings.cursorSpeed] } },
    }),
  };
  return session;
}

async function endSession(): Promise<void> {
  const s = session;
  session = null;
  if (!s) return;
  clearTimeout(s.idle);
  s.abort.abort();
  await s.tabs.dispose().catch(() => {});
}

/** Kill switch: stop the bridge's work too. */
export function stopBridge(): void {
  for (const deny of pendingApprovals.values()) deny();
  void endSession();
}

const pendingApprovals = new Map<string, () => void>();

/** Ask with a notification: Approve / Deny. */
function askByNotification(summary: string, site: string): Promise<boolean> {
  return new Promise((resolve) => {
    const id = `mcp-approve:${crypto.randomUUID()}`;
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      pendingApprovals.delete(id);
      chrome.notifications.onButtonClicked.removeListener(onButton);
      chrome.notifications.onClosed.removeListener(onClosed);
      clearTimeout(timer);
      void chrome.notifications.clear(id);
      resolve(ok);
    };
    const onButton = (nid: string, button: number) => nid === id && finish(button === 0);
    const onClosed = (nid: string) => nid === id && finish(false);
    const timer = setTimeout(() => finish(false), 120_000);
    pendingApprovals.set(id, () => finish(false));
    chrome.notifications.onButtonClicked.addListener(onButton);
    chrome.notifications.onClosed.addListener(onClosed);
    void chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title: `WebHand: an MCP client asks to act on ${site || 'this page'}`,
      message: summary.slice(0, 300),
      buttons: [{ title: 'Approve once' }, { title: 'Deny' }],
      requireInteraction: true,
      priority: 2,
    });
  });
}

async function call(name: string, rawArgs: Record<string, unknown>, settings: Settings): Promise<BridgeCallResult> {
  const tool = exposed(settings).find((t) => t.name === name);
  if (!tool) return { text: `Unknown or disabled tool "${name}".`, isError: true };
  const args = validateArgs(tool.schema, rawArgs);
  if (!args.ok) return { text: `Invalid arguments: ${args.errors.join('; ')}`, isError: true };
  const s = await ensureSession(settings);
  const { page, act } = s.tabs.drv();
  const tab = await page.getTab();
  const site = siteKey(tab.url) ?? '';
  const mode = await getSiteMode(tab.url);
  if (mode === 'blocked' && tool.name !== 'navigate') return { text: `${site || 'This site'} is blocked in WebHand's site permissions.`, isError: true };
  const provider = createProvider(settings.provider);
  const notes: string[] = [];
  const ctx: ToolContext = {
    tabId: s.tabs.current,
    signal: s.abort.signal,
    settings,
    page,
    act,
    tabs: s.tabs,
    vision: true, // images go back to the MCP client
    unattended: false,
    notes: { add: (t) => void notes.push(t), read: () => [...notes] },
    gif: { start: async () => {}, stop: async () => null },
    async askUser() {
      return 'ask_user is not available over MCP: ask your own user instead.';
    },
    async llm({ system, user, format }) {
      let text = '';
      for await (const chunk of provider.chat({
        model: settings.defaultModel,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0,
        numCtx: (await resolveContext(provider, settings.defaultModel, settings)).numCtx,
        signal: s.abort.signal,
        ...(format ? { format } : {}),
      })) {
        if (chunk.type === 'content') text += chunk.text;
      }
      return text.trim();
    },
  };
  const isAction = ACTION_TOOLS.includes(tool);
  if (isAction) await s.tabs.mark();
  const req = typeof tool.requiresApproval === 'function' ? await tool.requiresApproval(args.value, ctx) : tool.requiresApproval ? { reason: 'change' as const, level: 'sensitive' as const, summary: `Run ${tool.name}` } : null;
  if (req && (req.level === 'sensitive' || mode === 'ask')) {
    if (req.targetRef !== undefined) await page.highlight([req.targetRef], 'An MCP client wants to do this', 0).catch(() => {});
    const ok = await askByNotification(req.summary, site);
    await page.clearHighlight().catch(() => {});
    if (!ok) return { text: `The user DENIED this action (${req.summary}). It was not done. Do not retry it.`, isError: true };
  }
  try {
    const r = await tool.execute(args.value, ctx);
    if (!r.ok) return { text: r.error.message, isError: true };
    return { text: r.content, isError: false, ...(r.image ? { image: { data: r.image.data, mimeType: r.image.mimeType } } : {}) };
  } finally {
    // Release the tab (glow, debugger) after a quiet minute.
    if (session === s) s.idle = setTimeout(() => void endSession(), 60_000);
  }
}

onSettingsChanged((s) => void sync(s));
chrome.runtime.onStartup.addListener(() => void sync());
void sync();

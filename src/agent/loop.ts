import { createProvider } from '../providers';
import type { ThinkValue } from '../providers/think';
import type { ChatMessage, ChatStats, ModelInfo, Provider, ToolCall } from '../providers/types';
import { activeTab, createPageDriver, isRestrictedUrl } from '../background/page';
import { toDataUrl } from '../background/images';
import type { PageContextView, ToolCallView } from '../shared/chat';
import { LocalPilotError, toLPError, type LPError } from '../shared/errors';
import type { WorkerToPanel } from '../shared/messages';
import type { PageSnapshot } from '../shared/pageProtocol';
import { getSettings, type Settings } from '../shared/settings';
import { validateArgs } from '../shared/validate';
import { TOOLS, toolByName, toolSpecs } from '../tools/registry';
import type { PageDriver, ToolContext, ToolImage, ToolResult } from '../tools/types';
import { effectiveContext, fitToBudget, pageCharsFor, requestNumCtx, type ContextLimits } from './contextBudget';
import { composeUserMessage } from './pageContext';
import { buildSystemPrompt } from './prompt';

export interface TurnInput {
  requestId: string;
  model: string;
  think?: ThinkValue;
  windowId: number;
  /** Earlier turns, already compacted (see compactHistory). */
  history: ChatMessage[];
  userText: string;
  /** Attach a screenshot of the visible tab to this message. */
  screenshot: boolean;
}

type Send = (msg: WorkerToPanel) => void;

const modelCache = new Map<string, { info: ModelInfo; at: number }>();

async function modelInfo(provider: Provider, model: string): Promise<ModelInfo> {
  const key = `${provider.config.baseUrl}|${model}`;
  const hit = modelCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.info;
  const info = await provider.describeModel(model, AbortSignal.timeout(10_000)).catch((): ModelInfo => ({ id: model }));
  modelCache.set(key, { info, at: Date.now() });
  return info;
}

/** Gather the page context for this turn. Never throws: failures become a note. */
async function gatherContext(
  page: PageDriver | null,
  tab: chrome.tabs.Tab | null,
  settings: Settings,
  wantScreenshot: boolean,
  pageChars: number,
): Promise<{ snapshot?: PageSnapshot; image?: ToolImage; view: PageContextView; error?: LPError }> {
  const view: PageContextView = { url: tab?.url ?? '', title: tab?.title ?? '', chars: 0, elements: 0, truncated: false };
  if (!page || !tab) return { view };
  let snapshot: PageSnapshot | undefined;
  let image: ToolImage | undefined;
  let error: LPError | undefined;
  if (settings.autoPageContext) {
    try {
      snapshot = await page.snapshot({ filter: 'all', maxChars: pageChars });
      Object.assign(view, {
        url: snapshot.url,
        title: snapshot.title,
        chars: snapshot.text.length,
        elements: snapshot.elements,
        truncated: snapshot.truncated,
        snapshot: snapshot.text,
      });
    } catch (err) {
      error = toLPError(err);
      view.error = error;
    }
  }
  if (wantScreenshot && !isRestrictedUrl(tab.url)) {
    try {
      const shot = await page.screenshot({});
      image = shot.image;
      view.screenshot = toDataUrl(shot.thumb);
    } catch (err) {
      view.error ??= toLPError(err);
    }
  }
  return { snapshot, image, view, error };
}

function shorten(s: string, max = 6000): string {
  return s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more characters)` : s;
}

export async function runTurn(input: TurnInput, signal: AbortSignal, send: Send): Promise<void> {
  const { requestId } = input;
  if (!input.model) {
    throw new LocalPilotError({
      code: 'NO_MODEL_SELECTED',
      message: 'Pick a model first (top of the panel), or set a default in the options page.',
      help: 'provider',
    });
  }
  const settings = await getSettings();
  const provider = createProvider(settings.provider);
  const info = await modelInfo(provider, input.model);
  const vision = info.capabilities?.includes('vision') ?? false;
  // Unknown capabilities (OpenAI-compatible): offer tools and fall back if refused.
  let tools = info.capabilities && !info.capabilities.includes('tools') ? [] : TOOLS;

  let tab: (chrome.tabs.Tab & { id: number }) | null = null;
  try {
    tab = await activeTab(input.windowId);
  } catch {
    tab = null;
  }
  const page = tab ? createPageDriver(tab, { maxWidth: settings.screenshotMaxWidth }) : null;

  // Context window: smallest of the setting, the model's max and what Ollama loaded.
  const limits: ContextLimits = {
    setting: settings.numCtx,
    modelMax: info.contextLength,
    loaded: await provider.loadedContext?.(input.model, AbortSignal.timeout(3000)),
  };
  let budget = effectiveContext(limits);
  const numCtx = requestNumCtx(limits);

  const ctxInfo = await gatherContext(page, tab, settings, input.screenshot && vision, pageCharsFor(budget.tokens, settings.pageContextChars));
  if (tab) send({ type: 'chat/context', requestId, context: ctxInfo.view });

  const messages: ChatMessage[] = [
    { role: 'system', content: buildSystemPrompt({ tools, vision, canAct: false }) },
    ...input.history,
    {
      role: 'user',
      content: composeUserMessage(
        input.userText,
        { snapshot: ctxInfo.snapshot, url: tab?.url, title: tab?.title, error: ctxInfo.error?.message },
        Boolean(ctxInfo.image),
      ),
      ...(ctxInfo.image ? { images: [ctxInfo.image.data] } : {}),
    },
  ];

  const total: ChatStats = { promptTokens: 0, completionTokens: 0, totalMs: 0 };
  const summaries = new Map<string, string>();
  let trimmed = { compactedToolResults: 0, droppedMessages: 0 };
  for (let step = 0; step < settings.maxSteps; step++) {
    if (step > 0 && limits.loaded === undefined) {
      // The first request loaded the model: now /api/ps knows its real context.
      limits.loaded = await provider.loadedContext?.(input.model, AbortSignal.timeout(3000));
      budget = effectiveContext(limits);
    }
    const fitted = fitToBudget(messages, budget.tokens, summaries);
    trimmed = {
      compactedToolResults: Math.max(trimmed.compactedToolResults, fitted.compactedToolResults),
      droppedMessages: Math.max(trimmed.droppedMessages, fitted.droppedMessages),
    };
    let content = '';
    const calls: ToolCall[] = [];
    try {
      for await (const chunk of provider.chat({
        model: input.model,
        messages: fitted.messages,
        temperature: settings.temperature,
        numCtx,
        signal,
        tools: tools.length ? toolSpecs(tools) : undefined,
        think: input.think,
      })) {
        if (chunk.type === 'content') {
          content += chunk.text;
          send({ type: 'chat/delta', requestId, content: chunk.text });
        } else if (chunk.type === 'thinking') {
          send({ type: 'chat/delta', requestId, thinking: chunk.text });
        } else if (chunk.type === 'tool_call') {
          calls.push(chunk.call);
        } else {
          total.promptTokens = chunk.stats.promptTokens ?? total.promptTokens;
          total.completionTokens = (total.completionTokens ?? 0) + (chunk.stats.completionTokens ?? 0);
          total.totalMs = (total.totalMs ?? 0) + (chunk.stats.totalMs ?? 0);
          total.tokensPerSecond = chunk.stats.tokensPerSecond ?? total.tokensPerSecond;
        }
      }
    } catch (err) {
      if (err instanceof LocalPilotError && err.code === 'NO_TOOL_SUPPORT' && tools.length && step === 0) {
        tools = [];
        messages[0] = { role: 'system', content: buildSystemPrompt({ tools, vision, canAct: false }) };
        step--;
        continue;
      }
      throw err;
    }

    if (!calls.length) {
      if (limits.loaded === undefined) {
        // The model was loaded by this request: record what Ollama actually allocated.
        limits.loaded = await provider.loadedContext?.(input.model, AbortSignal.timeout(3000));
        budget = effectiveContext(limits);
      }
      const parts = [`setting ${limits.setting}`, limits.modelMax ? `model max ${limits.modelMax}` : 'model max unknown', limits.loaded ? `loaded ${limits.loaded}` : 'loaded unknown'];
      const trims = [
        trimmed.droppedMessages ? `dropped ${trimmed.droppedMessages} old messages` : '',
        trimmed.compactedToolResults ? `compacted ${trimmed.compactedToolResults} tool results` : '',
      ].filter(Boolean);
      total.contextWindow = budget.tokens;
      total.contextNote = `Context ${budget.tokens} tokens = smallest of ${parts.join(', ')}.${trims.length ? ` To fit: ${trims.join(', ')}.` : ''}`;
      send({ type: 'chat/done', requestId, stats: total });
      return;
    }

    messages.push({ role: 'assistant', content, toolCalls: calls });
    for (const call of calls) {
      if (signal.aborted) throw new LocalPilotError({ code: 'ABORTED', message: 'Stopped.' });
      const view: ToolCallView = { id: `${requestId}:${step}:${call.id}`, name: call.name, args: call.arguments, status: 'running' };
      send({ type: 'chat/tool', requestId, tool: view });
      const result = await executeTool(call, page, { settings, signal, vision });
      const done: ToolCallView = result.ok
        ? {
            ...view,
            status: 'done',
            summary: result.summary,
            content: shorten(result.content),
            thumb: result.thumb ? toDataUrl(result.thumb) : undefined,
          }
        : { ...view, status: 'error', error: result.error };
      if (result.ok && result.summary) summaries.set(call.id, result.summary);
      send({ type: 'chat/tool', requestId, tool: done });
      messages.push({
        role: 'tool',
        toolName: call.name,
        toolCallId: call.id,
        content: result.ok ? result.content : `Error: ${result.error.message}`,
        ...(result.ok && result.image && vision ? { images: [result.image.data] } : {}),
      });
    }
  }
  send({
    type: 'chat/error',
    requestId,
    error: { code: 'UNKNOWN', message: `Stopped after ${settings.maxSteps} steps (the max-steps limit in options).` },
  });
}

async function executeTool(
  call: ToolCall,
  page: PageDriver | null,
  base: { settings: Settings; signal: AbortSignal; vision: boolean },
): Promise<ToolResult> {
  const tool = toolByName(call.name);
  if (!tool) {
    return { ok: false, error: { code: 'UNKNOWN', message: `Unknown tool "${call.name}". Available: ${TOOLS.map((t) => t.name).join(', ')}.` } };
  }
  const args = validateArgs(tool.schema, call.arguments);
  if (!args.ok) {
    return { ok: false, error: { code: 'UNKNOWN', message: `Invalid arguments for ${call.name}: ${args.errors.join('; ')}` } };
  }
  if (!page) return { ok: false, error: { code: 'NO_TAB', message: 'There is no active tab to work with.' } };
  const ctx: ToolContext = { tabId: page.tab.id, signal: base.signal, settings: base.settings, page, vision: base.vision };
  try {
    return await tool.execute(args.value, ctx);
  } catch (err) {
    return { ok: false, error: toLPError(err) };
  }
}

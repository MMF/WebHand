import { createProvider, requestFacts } from '../providers';
import { resolveThink, type ThinkValue } from '../providers/think';
import type { ChatMessage, ChatStats, ModelInfo, Provider, ProviderRaw, ToolCall } from '../providers/types';
import { AgentTabSet } from './agentTabs';
import { addEvidence, noEvidence, unprovenClaim, type Evidence } from './claimGuard';
import { checkClaims, claimsRequest, mightClaim, parseClaims, type Claim } from './claims';
import { CreationGuard } from './creationGuard';
import { GifRecorder } from '../background/gifRecorder';
import { acceptsImages, createLooker, type Looker } from './vision';
import { CURSOR_MS } from '../shared/settings';
import { answerApproval, waitForApproval } from '../background/approvals';
import { activeTab, isRestrictedUrl } from '../background/page';
import { toDataUrl } from '../background/images';
import { describeClosed, describeDialog, type ClosedDialog } from '../shared/dialogs';
import { RETRY, type ApprovalPrompt, type PageContextView, type ToolCallView } from '../shared/chat';
import { WebHandError, toLPError, type LPError } from '../shared/errors';
import type { WorkerToPanel } from '../shared/messages';
import type { PageSnapshot } from '../shared/pageProtocol';
import { getSiteMode, siteKey } from '../shared/permissions';
import { getSettings, type Settings } from '../shared/settings';
import { validateArgs } from '../shared/validate';
import { ACTION_TOOLS, OPT_IN_TOOLS, QA_TOOLS, TOOLS, toolSpecs } from '../tools/registry';
import type { Tool } from '../tools/types';
import { wrapUntrusted } from '../shared/untrusted';
import { waitForUserAnswer } from '../background/approvals';
import type { ApprovalRequest, PageDriver, ToolContext, ToolImage, ToolResult } from '../tools/types';
import { modelInfo, resolveContext } from './autoContext';
import { CHARS_PER_TOKEN, effectiveContext, estimateRequest, fitToBudget, pageCharsFor, replyTokens, type ContextLimits } from './contextBudget';
import { fallbackInstructions, parseToolCalls, toTextCalls } from './fallbackParser';
import { findInjection, INJECTION_NOTE } from './injection';
import { LoopDetector } from './loopDetector';
import { composeUserMessage } from './pageContext';
import { buildSystemPrompt } from './prompt';
import { tabsOpenedBy } from './tabRegistry';
import { neededTools, Toolset, toolTokens } from './toolset';
import { taskStore, type TaskState } from './taskStore';

export interface TurnInput {
  requestId: string;
  model: string;
  think?: ThinkValue;
  windowId: number;
  /** 📌 Pinned tab: work here even if the user switches tabs. Else the active tab. */
  tabId?: number;
  /** Earlier turns, already compacted (see compactHistory). */
  history: ChatMessage[];
  userText: string;
  /** Attach a screenshot of the visible tab to this message. */
  screenshot: boolean;
  /** "ask" = Page Q&A: read the page and answer, no actions. Default "act". */
  mode?: 'act' | 'ask';
  /** Extra images for this message (base64 JPEG), e.g. "Ask about this image" from the context menu. */
  images?: string[];
  /** Nobody is watching (scheduled run): approvals and questions can't be answered. */
  unattended?: boolean;
  /** No page at all (a scheduled prompt without a URL): never fall back to the active tab. */
  noTab?: boolean;
}

type Send = (msg: WorkerToPanel) => void;

/** Short args for a GIF caption, e.g. `ref=12 text="Grace"`. */
function briefArgs(args: Record<string, unknown>): string {
  return Object.entries(args)
    .filter(([k]) => k !== 'reason')
    .map(([k, v]) => `${k}=${typeof v === 'string' ? JSON.stringify(v.length > 30 ? `${v.slice(0, 30)}…` : v) : JSON.stringify(v)}`)
    .join(' ')
    .slice(0, 70);
}

/** The notes scratchpad rides on the newest message (request copy only), so trimming never loses it. */
function withNotes(messages: ChatMessage[], notes: string[]): ChatMessage[] {
  if (!notes.length) return messages;
  const last = messages.at(-1);
  if (!last) return messages;
  const block = `\n\n[Your notes so far]\n${notes.map((n, i) => `${i + 1}. ${n}`).join('\n')}`;
  return [...messages.slice(0, -1), { ...last, content: last.content + block }];
}

const stoppedError = () => new WebHandError({ code: 'ABORTED', message: 'Stopped.' });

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
  if ((await getSiteMode(tab.url)) === 'blocked') {
    const error: LPError = { code: 'PAGE_RESTRICTED', message: `${siteKey(tab.url) ?? 'This site'} is blocked in WebHand's site permissions, so the page was not read.` };
    return { view: { ...view, error }, error };
  }
  let snapshot: PageSnapshot | undefined;
  let image: ToolImage | undefined;
  let error: LPError | undefined;
  if (settings.autoPageContext) {
    try {
      snapshot = await page.snapshot({ filter: 'all', maxChars: pageChars, compact: true });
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

async function resolveTab(input: Pick<TurnInput, 'tabId' | 'windowId' | 'noTab'>): Promise<(chrome.tabs.Tab & { id: number }) | null> {
  if (input.noTab) return null;
  if (input.tabId !== undefined) {
    const t = await chrome.tabs.get(input.tabId).catch(() => null);
    if (!t?.id) throw new WebHandError({ code: 'NO_TAB', message: 'The pinned tab was closed. Unpin it (📌) or pin another tab.' });
    return t as chrome.tabs.Tab & { id: number };
  }
  return activeTab(input.windowId).catch(() => null);
}

interface Env {
  settings: Settings;
  provider: Provider;
  info: ModelInfo;
  vision: boolean;
  /** Dual-model mode: the vision model describes images for a main model that can't see. */
  look: Looker | null;
  /** Native tool calling, or JSON-in-text fallback. */
  fallback: boolean;
  /** The agent's tabs (null when there is no web tab to work with). */
  tabs: AgentTabSet | null;
  /** Tools allowed this turn (Page Q&A mode allows no actions). */
  tools: readonly Tool[];
  /** The ones defined in the request. */
  toolset: Toolset;
  limits: ContextLimits;
  numCtx: number;
}

async function createEnv(input: TurnInput, tabId: number | null, signal: AbortSignal): Promise<Env> {
  const settings = await getSettings();
  const provider = createProvider(settings.provider);
  const { info, numCtx, auto, live } = await resolveContext(provider, input.model, settings);
  const limits: ContextLimits = {
    setting: auto ? numCtx : settings.numCtx,
    auto,
    modelMax: info.contextLength,
    // Loaded with less than we ask for: Ollama reloads it on the first request, so look again after that.
    loaded: live?.contextLength && live.contextLength >= numCtx ? live.contextLength : undefined,
  };
  // Context budget for the action outline: generous, but never more than ~35% of the window.
  const outlineChars = pageCharsFor(effectiveContext(limits).tokens, settings.pageContextChars);
  const vision = acceptsImages(input.model, info, settings);
  let look: Looker | null = null;
  if (!vision && settings.visionModel && settings.visionModel !== input.model) {
    const vInfo = await modelInfo(provider, settings.visionModel);
    // Unknown capabilities (OpenAI-compatible) count as "can see": the user picked it as the vision model.
    if (settings.visionOverrides[settings.visionModel] !== 'no' && (vInfo.capabilities?.includes('vision') ?? true)) {
      look = createLooker(provider, settings.visionModel, Math.min(numCtx, 16384), signal);
    }
  }
  // run_js only exists when turned on in settings (and then follows the site's mode).
  const tools = input.mode === 'ask' ? QA_TOOLS : settings.allowRunJs ? TOOLS : TOOLS.filter((t) => !OPT_IN_TOOLS.has(t.name));
  return {
    settings,
    provider,
    info,
    vision,
    look,
    tools,
    toolset: new Toolset(tools),
    // Known capabilities without "tools" → JSON fallback. Unknown → try native, fall back if refused.
    fallback: Boolean(info.capabilities && !info.capabilities.includes('tools')),
    tabs:
      tabId !== null
        ? new AgentTabSet(tabId, {
            maxWidth: settings.screenshotMaxWidth,
            driver: { outlineChars, signal, cursor: { enabled: settings.showCursor, ms: CURSOR_MS[settings.cursorSpeed] } },
            task: { id: input.requestId, title: input.userText.replace(/\s+/g, ' ').slice(0, 80) },
            isolated: input.unattended === true,
          })
        : null,
    limits,
    numCtx,
  };
}

function systemPrompt(env: Env, unattended = false, json = env.fallback): string {
  const base = buildSystemPrompt({ tools: env.toolset.core, moreTools: true, vision: env.vision, describedImages: env.look !== null, canAct: env.tabs !== null && env.tools !== QA_TOOLS, maxTabs: env.settings.maxAgentTabs, unattended });
  return json ? `${base}\n\n${fallbackInstructions(env.toolset.offered().map((t) => ({ name: t.name, description: t.description, schema: t.schema })))}` : base;
}

export async function runTurn(input: TurnInput, signal: AbortSignal, send: Send): Promise<void> {
  const { requestId } = input;
  if (!input.model) {
    throw new WebHandError({
      code: 'NO_MODEL_SELECTED',
      message: 'Pick a model first (top of the panel), or set a default in the settings page.',
      help: 'provider',
    });
  }
  const tab = await resolveTab(input);
  const env = await createEnv(input, tab?.id ?? null, signal);
  const budget = effectiveContext(env.limits);
  const ctxInfo = await gatherContext(env.tabs?.drv().page ?? null, tab, env.settings, input.screenshot && (env.vision || env.look !== null), pageCharsFor(budget.tokens, env.settings.pageContextChars));
  if (tab) send({ type: 'chat/context', requestId, context: ctxInfo.view });
  // Images attached to the message itself (context menu → "about this image").
  const extraImages = input.images ?? [];
  let extraDescribed = '';
  if (extraImages.length && !env.vision) {
    if (env.look) {
      for (const data of extraImages) {
        const d = await env.look({ data, width: 0, height: 0, mimeType: 'image/jpeg' }, { question: input.userText }).catch((err: unknown) => `(the vision model failed: ${toLPError(err).message})`);
        extraDescribed += `\n\nThe user attached an image. A separate vision model describes it:\n${wrapUntrusted(d, { url: tab?.url ?? '', title: 'attached image' })}`;
      }
    } else extraDescribed = '\n\n(The user attached an image, but this model cannot see images and no vision model is set.)';
  }
  // Dual-model: the vision model describes the attached screenshot; the main model gets text.
  let described: string | undefined;
  if (ctxInfo.image && !env.vision && env.look) {
    described = await env.look(ctxInfo.image, { question: input.userText, url: tab?.url, title: tab?.title }).catch((err: unknown) => {
      if (signal.aborted) throw err;
      return `(the vision model failed: ${toLPError(err).message})`;
    });
    send({ type: 'chat/context', requestId, context: { ...ctxInfo.view, described: { model: env.settings.visionModel, text: described } } });
  }

  const state: TaskState = {
    requestId,
    input: { ...input, history: [] }, // history lives in `messages`
    messages: [
      { role: 'system', content: systemPrompt(env, input.unattended) },
      ...input.history,
      {
        role: 'user',
        content: composeUserMessage(
          input.userText,
          { snapshot: ctxInfo.snapshot, url: tab?.url, title: tab?.title, error: ctxInfo.error?.message },
          Boolean(ctxInfo.image) && env.vision,
          described,
        ) + extraDescribed,
        ...((ctxInfo.image && env.vision) || (extraImages.length && env.vision)
          ? { images: [...(ctxInfo.image && env.vision ? [ctxInfo.image.data] : []), ...(env.vision ? extraImages : [])] }
          : {}),
      },
    ],
    requestIndex: input.history.length + 1,
    step: 0,
    tabId: env.tabs?.current ?? null,
    pageStateIds: [],
    summaries: [],
    status: 'running',
    updatedAt: Date.now(),
  };
  await runSteps(state, env, signal, send);
}

/** Continue a task that was cut off when Chrome suspended the service worker. */
export async function resumeTask(state: TaskState, signal: AbortSignal, send: Send): Promise<void> {
  if (state.tabId !== null) {
    const t = await chrome.tabs.get(state.tabId).catch(() => null);
    if (!t) throw new WebHandError({ code: 'NO_TAB', message: 'The tab this task was working in has been closed, so it cannot resume.' });
  }
  const env = await createEnv(state.input, state.tabId, signal);
  state.messages[0] = { role: 'system', content: systemPrompt(env, state.input.unattended) };
  state.messages.push({
    role: 'user',
    content: 'WebHand was interrupted (the browser suspended it) and has now resumed. Continue the task from where you left off. The page may have changed: call read_page first if you need fresh refs.',
  });
  await runSteps(state, env, signal, send);
}

/** One model reply. */
interface Reply {
  content: string;
  calls: ToolCall[];
  raw?: ProviderRaw;
  /** Asked for in JSON mode: tool calls are text. */
  json: boolean;
  /** It stopped at the length limit. */
  cut: boolean;
}

interface Grant {
  category: string;
  site: string;
  summary: string;
  remaining: number;
}

async function runSteps(state: TaskState, env: Env, signal: AbortSignal, send: Send): Promise<void> {
  const { requestId } = state;
  const { input } = state;
  const { settings, provider, limits } = env;
  const messages = state.messages;
  const summaries = new Map(state.summaries);
  const loops = new LoopDetector();
  let budget = effectiveContext(limits);
  const total: ChatStats = { promptTokens: 0, completionTokens: 0, totalMs: 0 };
  let trimmed = { compactedToolResults: 0, droppedMessages: 0 };
  let parseRetried = false;
  /** Steps that only worked as JSON text: after two, the task stays in that mode. */
  let jsonRescues = 0;
  /** A text answer that hit the length limit is continued; this is what came before. */
  let partial = '';
  let continued = 0;
  /** A page in this task tried to instruct the assistant. */
  let injected = false;
  /** Messages already searched for that: only this task's, not the chat before it. */
  let inspected = state.requestIndex ?? 1;
  /** Messages already searched for hints that a rare tool is needed. */
  let searched = 0;
  /** JSON mode: how many tools the system prompt describes. */
  let toolsInPrompt = env.toolset.offered().length;
  const toolNames = () => [...env.tools.map((t) => t.name), 'more_tools'];
  let nudged = false;
  /** Action tools ran in this turn: then the task should end with done. */
  let acted = false;
  /** "Allow similar actions on this site for this task": tool|reason|site keys. */
  const allowSimilar = new Set<string>();
  /** A sensitive approval also covers the confirmation dialog that follows it (next action only). */
  let grant: Grant | null = null;
  const creations = new CreationGuard();
  const notes: string[] = state.notes ?? [];
  const gif = new GifRecorder();
  const evidence: Evidence = { ...noEvidence(), ...state.evidence };
  /** Dialogs closed before this task (or its last saved step) are not news. */
  const since = state.updatedAt;
  /** A claim no tool result backs up is sent back once, then shown with a warning. */
  let claimReturned = false;
  /** Dialogs the user closed that the model hasn't been told about. */
  const pendingClosed: ClosedDialog[] = [];
  /** Scheduled run: done came without the answer the user is waiting for; asked for once. */
  let answerRequested = false;
  /** done came without a usable actions_claimed; asked for once. */
  let claimsRequested = false;
  const openTabs = async () => {
    const owned = env.tabs ? await env.tabs.list() : [];
    const titles = (owner: 'opened' | 'unknown') => owned.filter((t) => t.owner === owner).map((t) => t.title || t.url);
    return { opened: titles('opened'), unknown: titles('unknown') };
  };
  const unproven = async (text: string, report: boolean): Promise<string | null> => {
    noteDialogs();
    return unprovenClaim(text, evidence, await openTabs(), { report });
  };
  /** Check the actions an answer claims, in any language; asks the model to list them if it didn't. */
  const unprovenActions = async (text: string, listed: readonly Claim[] = []): Promise<string | null> => {
    let claims: readonly Claim[] | null = listed;
    if (!listed.length) {
      if (!mightClaim(text)) return null;
      claims = await oneShot(claimsRequest(text), resolveThink(env.info, 'low')).then(parseClaims, (err: unknown) => {
        if (signal.aborted) throw err;
        return null; // the server failed: the English check still stands
      });
    }
    return claims?.length ? checkClaims(claims, evidence, await openTabs()) : null;
  };
  const unconfirmed = (problem: string) => `⚠️ **Not confirmed by WebHand:** ${problem}.`;
  const claimFeedback = (problem: string) =>
    `Your answer was not accepted: ${problem}. Never report success you did not observe. Investigate and do it with your tools now (tabs_list shows which tabs are open, tabs_close_all_opened closes the ones you opened), or tell the user plainly what was not done.`;

  const persist = () =>
    taskStore.save({
      requestId,
      input,
      messages,
      requestIndex: state.requestIndex,
      step: state.step,
      tabId: env.tabs?.current ?? null,
      pageStateIds: state.pageStateIds,
      summaries: [...summaries],
      notes,
      evidence,
    });

  try {
    await persist();
    for (; state.step < settings.maxSteps; state.step++) {
      const step = state.step;
      if (signal.aborted) throw stoppedError();
      if (step > 0 && limits.loaded === undefined) {
        limits.loaded = (await provider.loaded?.(input.model, AbortSignal.timeout(3000)))?.contextLength;
        budget = effectiveContext(limits);
      }
      await reportDialogs();
      await checkForInjection();
      // Only the newest page outline stays in full: older ones shrink to their summary.
      const latestPage = state.pageStateIds.at(-1);
      const compacted = messages.map((m) =>
        m.toolCallId && m.toolCallId !== latestPage && state.pageStateIds.includes(m.toolCallId) ? { ...m, content: summaries.get(m.toolCallId) ?? m.content } : m,
      );
      await updateTools();
      let reply: Reply;
      try {
        reply = await askModel(compacted);
      } catch (err) {
        if (err instanceof WebHandError && err.code === 'NO_TOOL_SUPPORT' && !env.fallback) {
          env.fallback = true;
          messages[0] = { role: 'system', content: systemPrompt(env, input.unattended) };
          toolsInPrompt = env.toolset.offered().length;
          state.step--;
          continue;
        }
        throw err;
      }
      const { content, raw, json } = reply;
      let { calls } = reply;

      let fallbackCalls = false;
      if (!calls.length) {
        const parsed = parseToolCalls(content, toolNames());
        // Native models sometimes write the call as text: accept it when that's all they wrote.
        if (parsed.calls.length && (json || parsed.text.length < 200)) {
          calls = parsed.calls.map((c, i) => ({ id: `fb-${step}-${i}`, name: c.name, arguments: c.arguments }));
          fallbackCalls = true;
          if (json && parsed.text) send({ type: 'chat/delta', requestId, content: `${parsed.text}\n\n` });
        } else if (json && parsed.attempted && parsed.error && !parseRetried) {
          parseRetried = true;
          messages.push({ role: 'assistant', content, ...(raw ? { raw } : {}) });
          messages.push({ role: 'user', content: `Your tool call could not be used: ${parsed.error}\nReply again with exactly one \`\`\`json block like {"tool": "click", "args": {"ref": 12}}, or answer without a JSON block if you are done.` });
          continue;
        }
        if (!calls.length && reply.cut && content.trim() && !parsed.attempted && continued < 3) {
          // A long answer hit the reply limit: let the model finish it.
          continued++;
          partial += content;
          if (json) send({ type: 'chat/delta', requestId, content });
          messages.push({ role: 'assistant', content, ...(raw ? { raw } : {}) });
          messages.push({ role: 'user', content: 'Your answer was cut off at the length limit. Continue exactly where it stopped. Do not repeat anything and do not comment on this.' });
          continue;
        }
        if (!calls.length) {
          const tail = parsed.text || content;
          const said = partial + tail;
          partial = '';
          let problem = await unproven(said, false);
          // About to be asked for done, which lists its actions itself: no need for the follow-up.
          if (!problem && (!acted || nudged)) problem = await unprovenActions(said);
          if (problem && !claimReturned) {
            claimReturned = true;
            // Streamed text is already on screen: say at once that it isn't confirmed.
            if (!json) send({ type: 'chat/delta', requestId, content: `\n\n*Not confirmed: ${problem}. Checking…*\n\n` });
            messages.push({ role: 'assistant', content, ...(raw ? { raw } : {}) });
            messages.push({ role: 'user', content: claimFeedback(problem) });
            continue;
          }
          if (json) send({ type: 'chat/delta', requestId, content: tail });
          if (acted && !nudged) {
            // Tasks end with done (it shows the verified result); nudge once, then accept text.
            nudged = true;
            messages.push({ role: 'assistant', content, ...(raw ? { raw } : {}) });
            messages.push({ role: 'user', content: 'If the task is complete, call done with a summary of the verified outcome. If you need something from the user, call ask_user. Otherwise continue with the next action.' });
            continue;
          }
          if (problem) send({ type: 'chat/delta', requestId, content: `\n\n${unconfirmed(problem)}` });
          await finish({ answer: said, unconfirmed: problem !== null });
          return;
        }
      }

      partial = '';
      if (json && !env.fallback && ++jsonRescues >= 2) {
        env.fallback = true;
        messages[0] = { role: 'system', content: systemPrompt(env, input.unattended) };
      }

      messages.push(fallbackCalls ? { role: 'assistant', content, ...(raw ? { raw } : {}) } : { role: 'assistant', content, toolCalls: calls, ...(raw ? { raw } : {}) });
      for (let i = 0; i < calls.length; i++) {
        const call = calls[i] as ToolCall;
        const viewId = `${requestId}:${step}:${call.id}`;
        if (signal.aborted) {
          for (const rest of calls.slice(i)) {
            send({ type: 'chat/tool', requestId, tool: { id: `${requestId}:${step}:${rest.id}`, name: rest.name, args: rest.arguments, status: 'skipped', note: 'Not run: stopped before this step.' } });
          }
          throw stoppedError();
        }
        const result = await runCall(call, viewId);
        if (result.ok && result.final) {
          messages.push({ role: fallbackCalls ? 'user' : 'tool', toolName: call.name, toolCallId: call.id, content: result.content });
          for (const rest of calls.slice(i + 1)) {
            send({ type: 'chat/tool', requestId, tool: { id: `${requestId}:${step}:${rest.id}`, name: rest.name, args: rest.arguments, status: 'skipped', note: 'Not run: the task was already finished.' } });
          }
          await finish({ answer: result.final.result, unconfirmed: result.final.unconfirmed });
          return;
        }
        const toolMsg: ChatMessage = fallbackCalls
          ? { role: 'user', toolCallId: call.id, content: `Result of ${call.name}:\n${result.ok ? result.content : `Error: ${result.error.message}`}` }
          : { role: 'tool', toolName: call.name, toolCallId: call.id, content: result.ok ? result.content : `Error: ${result.error.message}` };
        if (result.ok && result.image && env.vision) toolMsg.images = [result.image.data];
        messages.push(toolMsg);
        if (result.ok) {
          // Compact form: the observation without the page outline.
          summaries.set(call.id, result.pageState ? `[Earlier result] ${result.content.split('\n\nPage now')[0]}` : (result.summary ?? ''));
          if (result.pageState) state.pageStateIds.push(call.id);
        }
        if (loops.blocked >= 3) {
          send({ type: 'chat/delta', requestId, content: '\n\nI stopped because I kept repeating the same action without progress. Could you tell me more about what you want, or do that step yourself?' });
          await finish();
          return;
        }
        if (signal.aborted) {
          for (const rest of calls.slice(i + 1)) {
            send({ type: 'chat/tool', requestId, tool: { id: `${requestId}:${step}:${rest.id}`, name: rest.name, args: rest.arguments, status: 'skipped', note: 'Not run: stopped before this step.' } });
          }
          throw stoppedError();
        }
      }
      state.step = step + 1;
      await persist();
      state.step = step; // the for-loop increments
    }
    send({
      type: 'chat/error',
      requestId,
      error: { code: 'UNKNOWN', message: `Stopped after ${settings.maxSteps} steps (the max-steps limit in settings).` },
    });
    await taskStore.clear(requestId);
  } catch (err) {
    if (signal.aborted || (err instanceof WebHandError && err.code === 'ABORTED')) await taskStore.clear(requestId);
    throw err;
  } finally {
    await env.tabs?.dispose();
    // However the task ended, offer to close what it left open.
    const left = env.tabs ? await tabsOpenedBy(requestId).catch(() => []) : [];
    if (left.length) send({ type: 'task/tabs', requestId, open: left.map(({ title, url }) => ({ title, url })) });
  }

  /** A note from WebHand in a message: before the user's request, or at the end of a tool result. */
  function addNote(m: ChatMessage, note: string): void {
    const ask = m.content.lastIndexOf('\n\nUser request: ');
    m.content = ask >= 0 ? `${m.content.slice(0, ask)}\n\n${note}${m.content.slice(ask)}` : `${m.content}\n\n${note}`;
  }

  /** Collect what happened with dialogs; returns those the user closed. */
  function noteDialogs(): ClosedDialog[] {
    const closed: ClosedDialog[] = [];
    for (const { act } of env.tabs?.used() ?? []) {
      const news = act.dialogNews();
      evidence.dialogs = [...evidence.dialogs, ...news.opened.map((d) => d.message)].slice(-50);
      closed.push(...news.closed.filter((c) => c.at >= since));
    }
    pendingClosed.push(...closed);
    return pendingClosed;
  }

  /** Tell the model at once when the user answered a dialog, or when one opened while it was thinking. */
  async function reportDialogs(): Promise<void> {
    const last = messages.at(-1);
    if (!env.tabs || !last || last.role === 'assistant') return;
    const open = await env.tabs.drv().act.currentDialog();
    const notes = noteDialogs()
      .splice(0)
      .map((c) => describeClosed(c, !open));
    if (open) {
      const text = describeDialog(open);
      if (!last.content.includes(text)) notes.push(text);
    }
    if (!notes.length) return;
    const note = `[WebHand: ${notes.join('\n')}]`;
    addNote(last, note);
    // The short form of this result is what stays in the conversation later.
    const short = last.toolCallId ? summaries.get(last.toolCallId) : undefined;
    if (last.toolCallId && short !== undefined) summaries.set(last.toolCallId, `${short}\n${note}`);
  }

  /** Page text that gives orders: tell the model (outside the page's block) and the user, once. */
  async function checkForInjection(): Promise<void> {
    const from = inspected;
    inspected = messages.length;
    if (injected) return;
    for (const m of messages.slice(from)) {
      const text = m.role === 'assistant' ? null : findInjection(m.content);
      if (!text) continue;
      injected = true;
      addNote(m, INJECTION_NOTE);
      const tab = await env.tabs?.drv().page.getTab().catch(() => null);
      send({ type: 'task/injection', requestId, site: siteKey(tab?.url) ?? '', text });
      return;
    }
  }

  /** Define the rare tools that the request, the page or the state of the task now calls for. */
  async function updateTools(): Promise<void> {
    const fresh = messages
      .slice(Math.max(1, searched))
      .filter((m) => m.role !== 'assistant')
      .map((m) => m.content)
      .join('\n');
    searched = messages.length;
    const drv = env.tabs?.drv();
    const tab = await drv?.page.getTab().catch(() => null);
    env.toolset.load(
      neededTools(
        {
          request: input.userText,
          fresh,
          url: tab?.url,
          tabs: env.tabs ? (await env.tabs.list().catch(() => [])).length : 0,
          dialogOpen: Boolean(drv?.act.dialog()),
          trimmed: trimmed.droppedMessages > 0 || trimmed.compactedToolResults > 0,
        },
        env.tools,
      ),
    );
    const n = env.toolset.offered().length;
    // JSON mode describes the tools in the system prompt.
    if (env.fallback && n !== toolsInPrompt) messages[0] = { role: 'system', content: systemPrompt(env, input.unattended) };
    toolsInPrompt = n;
  }

  /**
   * Ask for the next step. A reply that was cut off or isn't a valid tool call must not end
   * the task, so it is asked for again: as it was, then with much less context and little
   * thinking, then with tool calls written as plain JSON, which the server doesn't parse.
   */
  async function askModel(history: ChatMessage[]): Promise<Reply> {
    const RETRIES = ['same request', 'less context, low thinking', 'tool calls as plain JSON'];
    const attempts = env.fallback ? 3 : 4;
    const requestIndex = state.requestIndex;
    for (let attempt = 0; ; attempt++) {
      if (signal.aborted) throw stoppedError();
      const hard = attempt >= 2;
      const json = env.fallback || attempt === 3;
      const think = hard && input.think ? resolveThink(env.info, 'low') : input.think;
      const tools = json ? undefined : toolSpecs(env.toolset.offered());
      const reserve = replyTokens(input.think, budget.tokens);
      const system: ChatMessage = json && !env.fallback ? { role: 'system', content: systemPrompt(env, input.unattended, true) } : (history[0] as ChatMessage);
      const overhead = estimateRequest([], tools) + Math.ceil(notes.join('\n').length / CHARS_PER_TOKEN);
      // Never send more than fits: the server would cut the prompt or the reply without saying so.
      const fitted = fitToBudget([system, ...history.slice(1)], budget.tokens, summaries, { reserve, overhead, hard, ...(requestIndex !== undefined ? { requestIndex } : {}) });
      trimmed = {
        compactedToolResults: Math.max(trimmed.compactedToolResults, fitted.compactedToolResults),
        droppedMessages: Math.max(trimmed.droppedMessages, fitted.droppedMessages),
      };
      const sent = withNotes(json && !env.fallback ? toTextCalls(fitted.messages) : fitted.messages, notes);
      const room = budget.tokens - estimateRequest(sent, tools);
      const reply: Reply = { content: '', calls: [], json, cut: false };
      let failure: LPError | null = null;
      try {
        for await (const chunk of provider.chat({
          model: input.model,
          messages: sent,
          temperature: settings.temperature,
          numCtx: env.numCtx,
          // The trimmed retry has room to spare: let the reply use it.
          numPredict: hard ? Math.max(reserve, Math.min(reserve * 2, room)) : reserve,
          signal,
          tools,
          think,
        })) {
          if (chunk.type === 'content') {
            reply.content += chunk.text;
            // JSON mode: hold text back until we know which part is a tool call.
            if (!json) send({ type: 'chat/delta', requestId, content: chunk.text });
          } else if (chunk.type === 'thinking') {
            send({ type: 'chat/delta', requestId, thinking: chunk.text });
          } else if (chunk.type === 'tool_call') {
            reply.calls.push(chunk.call);
          } else if (chunk.type === 'raw') {
            reply.raw = chunk.raw;
          } else {
            reply.cut = chunk.cut === true;
            total.promptTokens = chunk.stats.promptTokens ?? total.promptTokens;
            total.completionTokens = (total.completionTokens ?? 0) + (chunk.stats.completionTokens ?? 0);
            total.totalMs = (total.totalMs ?? 0) + (chunk.stats.totalMs ?? 0);
            total.tokensPerSecond = chunk.stats.tokensPerSecond ?? total.tokensPerSecond;
          }
        }
        // Cut off while still thinking, or in the middle of a call written as text.
        if (reply.cut && !reply.calls.length) {
          const parsed = parseToolCalls(reply.content, toolNames());
          if (!reply.content.trim() || (parsed.attempted && !parsed.calls.length)) {
            failure = { code: 'BAD_TOOL_CALL', message: `The model used up its reply limit${reply.content.trim() ? ' in the middle of a tool call' : ' before it answered'}.`, detail: requestFacts(provider, { model: input.model, messages: sent, temperature: 0, numCtx: env.numCtx, numPredict: reserve, signal, ...(tools ? { tools } : {}) }) };
          }
        }
      } catch (err) {
        if (!(err instanceof WebHandError) || err.code !== 'BAD_TOOL_CALL') throw err;
        failure = err.toJSON();
      }
      if (!failure) return reply;
      if (attempt + 1 >= attempts) throw new WebHandError({ ...failure, message: `${failure.message} WebHand asked ${attempts} times, the last ones with less context.` });
      send({
        type: 'chat/tool',
        requestId,
        tool: {
          id: `${requestId}:${state.step}:retry-${attempt + 1}`,
          name: RETRY,
          args: {},
          status: 'done',
          summary: 'Retried: model output was cut off',
          note: `Retry ${attempt + 1} of ${attempts - 1}: ${RETRIES[attempt]}`,
          content: [failure.message, failure.detail].filter(Boolean).join('\n'),
        },
      });
    }
  }

  /** One request outside the conversation, without tools. */
  async function oneShot({ system, user, format }: { system: string; user: string; format?: Record<string, unknown> }, think: ThinkValue | undefined): Promise<string> {
    let text = '';
    for await (const chunk of provider.chat({
      model: input.model,
      messages: fitToBudget(
        [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        budget.tokens,
        undefined,
        { reserve: replyTokens(input.think, budget.tokens) },
      ).messages,
      temperature: 0,
      numCtx: env.numCtx,
      signal,
      // A validated level: some models return [] for structured output with thinking off.
      ...(think !== undefined ? { think } : {}),
      ...(format ? { format } : {}),
    })) {
      if (chunk.type === 'content') text += chunk.text;
    }
    return text.trim();
  }

  async function finish(outcome: { answer?: string; unconfirmed?: boolean } = {}): Promise<void> {
    if (limits.loaded === undefined) {
      // The model was loaded by this request: record what Ollama actually allocated.
      limits.loaded = (await provider.loaded?.(input.model, AbortSignal.timeout(3000)))?.contextLength;
      budget = effectiveContext(limits);
    }
    const parts = [`${limits.auto ? 'auto' : 'setting'} ${limits.setting}`, limits.modelMax ? `model max ${limits.modelMax}` : 'model max unknown', limits.loaded ? `loaded ${limits.loaded}` : 'loaded unknown'];
    const trims = [
      trimmed.droppedMessages ? `dropped ${trimmed.droppedMessages} old messages` : '',
      trimmed.compactedToolResults ? `compacted ${trimmed.compactedToolResults} tool results` : '',
    ].filter(Boolean);
    total.contextWindow = budget.tokens;
    total.contextNote = `Context ${budget.tokens} tokens = smallest of ${parts.join(', ')}.${trims.length ? ` To fit: ${trims.join(', ')}.` : ''}`;
    const offered = env.toolset.offered();
    total.contextNote += ` Tool definitions: ~${toolTokens(offered).toLocaleString('en-US')} tokens (${offered.length} tools).`;
    await taskStore.clear(requestId);
    send({ type: 'chat/done', requestId, stats: total, ...(outcome.answer?.trim() ? { answer: outcome.answer.trim() } : {}), ...(outcome.unconfirmed ? { unconfirmed: true } : {}) });
  }

  /** Validate → site mode → loop check → approval → execute, reporting each stage to the panel. */
  async function runCall(call: ToolCall, viewId: string): Promise<ToolResult> {
    const view: ToolCallView = { id: viewId, name: call.name, args: call.arguments, status: 'running' };
    const fail = (error: LPError, status: ToolCallView['status'] = 'error', note?: string): ToolResult => {
      send({ type: 'chat/tool', requestId, tool: { ...view, status, error, note } });
      return { ok: false, error };
    };
    // A tool that exists but wasn't defined yet still runs: the model may know it from the prompt.
    const tool = env.tools.find((t) => t.name === call.name) ?? env.toolset.offered().find((t) => t.name === call.name);
    env.toolset.load([call.name]);
    if (!tool) {
      const qa = env.tools === QA_TOOLS && TOOLS.some((t) => t.name === call.name);
      return fail({
        code: 'UNKNOWN',
        message: qa
          ? `"${call.name}" is not available: the user chose Page Q&A mode (answer questions, take no actions). Answer from the page, or tell the user to switch to Act mode.`
          : OPT_IN_TOOLS.has(call.name)
            ? `${call.name} is turned off in WebHand settings. Do it with the other tools, or tell the user it needs ${call.name}.`
            : `Unknown tool "${call.name}". Available: ${env.tools.map((t) => t.name).join(', ')}.`,
      });
    }
    let args = validateArgs(tool.schema, call.arguments);
    if (tool.name === 'done' && !args.ok) {
      // A model that can't write the list must not be stuck here: ask once, then find out ourselves.
      if (claimsRequested) args = validateArgs(tool.schema, { ...call.arguments, actions_claimed: [] });
      claimsRequested = true;
    }
    if (!args.ok) return fail({ code: 'UNKNOWN', message: `Invalid arguments for ${call.name}: ${args.errors.join('; ')}` });
    const tabs = env.tabs;
    if (!tabs) return fail({ code: 'NO_TAB', message: 'There is no tab to work with.' });
    const { page, act } = tabs.drv();
    let unconfirmedDone = false;
    if (tool.name === 'done') {
      const answer = typeof args.value.result === 'string' ? args.value.result.trim() : '';
      if (input.unattended && !answer && !answerRequested) {
        answerRequested = true;
        return fail(
          { code: 'UNKNOWN', message: 'Not finished yet: this is a scheduled run, and the user is shown only "result". Call done again with the answer to their request in "result", in the format they asked for. "summary" goes to the log.' },
          'error',
          'Asked for the answer itself',
        );
      }
      const problem =
        (await unproven(String(args.value.summary), true)) ??
        (answer ? await unproven(answer, false) : null) ??
        (await unprovenActions([String(args.value.summary), answer].join('\n').trim(), args.value.actions_claimed as Claim[]));
      if (problem && !claimReturned) {
        claimReturned = true;
        return fail({ code: 'UNKNOWN', message: claimFeedback(problem) }, 'error', 'Not accepted: no tool result backs this up');
      }
      if (problem) {
        unconfirmedDone = true;
        args.value.summary = `${String(args.value.summary)}\n\n${unconfirmed(problem)}`;
      }
    }

    const ctx: ToolContext = {
      tabId: tabs.current,
      signal,
      settings,
      page,
      act,
      tabs,
      unattended: input.unattended === true,
      gif: {
        start: async () => {
          gif.start();
          await gif.frame(tabs.current, 'Start', 800);
        },
        stop: (filename) => gif.stop(filename),
      },
      llm: (req) => oneShot(req, input.think),
      notes: {
        add(text: string) {
          notes.push(text);
        },
        read: () => [...notes],
      },
      loadTools: (names) => env.toolset.load(names),
      vision: env.vision,
      ...(env.look ? { look: (image: ToolImage, question?: string) => (env.look as Looker)(image, { question, url: tab?.url, title: tab?.title }) } : {}),
      async askUser(question, options) {
        if (input.unattended) return 'Nobody is at the computer: this is a scheduled run. Do what you can without an answer, and say in done what needs the user.';
        const q = { id: viewId, question, ...(options?.length ? { options } : {}) };
        send({ type: 'chat/tool', requestId, tool: { ...view, status: 'awaiting-user', question: q } });
        const answer = await waitForUserAnswer(viewId, signal);
        if (answer !== null) {
          view.answer = answer; // kept on the card's later updates
          send({ type: 'chat/tool', requestId, tool: { ...view, status: 'running' } });
        }
        return answer;
      },
    };
    const isAction = ACTION_TOOLS.includes(tool);
    if (isAction) acted = true;
    const tab = await page.getTab().catch(() => null);
    const site = siteKey(tab?.url) ?? '';
    const mode = await getSiteMode(tab?.url);
    if (mode === 'blocked' && tool.name !== 'navigate') {
      return fail({ code: 'PAGE_RESTRICTED', message: `${site || 'This site'} is blocked in WebHand's site permissions. Tell the user; do not try to work around it.` });
    }

    const loopKey = LoopDetector.key(call.name, args.value);
    const loopMsg = loops.check(loopKey);
    if (loopMsg) return fail({ code: 'UNKNOWN', message: loopMsg }, 'error', 'Blocked by loop detection');

    // Don't create the same thing twice: the first attempt usually worked.
    const kind = tool.creation ? await tool.creation(args.value, ctx).catch(() => null) : null;
    const reasonArg = typeof args.value.reason === 'string' ? args.value.reason : undefined;
    const dupMsg = creations.check(kind, reasonArg);
    if (dupMsg) return fail({ code: 'UNKNOWN', message: dupMsg }, 'error', 'Blocked: would repeat a create action');

    send({ type: 'chat/tool', requestId, tool: view });
    if (isAction) await tabs.mark();

    // ── Approval ──
    let note: string | undefined;
    let req: ApprovalRequest | null = null;
    try {
      req = typeof tool.requiresApproval === 'function' ? await tool.requiresApproval(args.value, ctx) : tool.requiresApproval ? { reason: 'change', level: 'sensitive', summary: `Run ${tool.name}` } : null;
    } catch (err) {
      return fail(toLPError(err));
    }
    if (isAction && grant) grant.remaining--;
    if (grant && grant.remaining < 0) grant = null;
    if (req) {
      const similarKey = req.reason === 'tab-limit' ? req.reason : `${tool.name}|${req.reason}|${site}`;
      const covered = grant !== null && grant.site === site && req.dialog !== undefined && (req.level === 'change' || req.reason === grant.category);
      const taskScope = req.level === 'change' || req.allowTask === true;
      const allowed = taskScope && allowSimilar.has(similarKey);
      const needed = !covered && !allowed && (req.level === 'sensitive' || mode === 'ask');
      if (covered) note = `Covered by your approval of: ${grant?.summary}`;
      else if (allowed && req.reason === 'tab-limit') note = 'Over the tab limit: you allowed more tabs for this task';
      else if (allowed && mode === 'ask') note = `Allowed: you allowed similar actions on ${site} for this task`;
      if (needed && input.unattended) {
        const error: LPError = {
          code: 'UNKNOWN',
          message: `Not done: this needs the user's approval (${req.summary}), and nobody is at the computer (scheduled run). Do not retry it; finish with done and say that it needs the user.`,
        };
        send({ type: 'chat/tool', requestId, tool: { ...view, status: 'denied', error, note: 'Needs your approval: not run in a scheduled task' } });
        return { ok: false, error };
      }
      if (needed) {
        const approval: ApprovalPrompt = {
          id: viewId,
          reason: req.reason,
          level: req.level,
          summary: req.summary,
          site,
          allowTask: taskScope,
          ...(req.needsFile ? { needsFile: req.needsFile } : {}),
          ...(injected ? { injection: true } : {}),
        };
        send({ type: 'chat/tool', requestId, tool: { ...view, status: 'awaiting-approval', approval } });
        if (req.targetRef !== undefined) await page.highlight([req.targetRef], 'Waiting for your approval', 0).catch(() => {});
        // The user may answer the dialog itself instead: then there is nothing left to approve.
        let moot = false;
        if (tool.name === 'handle_dialog') {
          void act.dialogClosed().then(() => {
            moot = true;
            answerApproval(viewId, { decision: 'approve' });
          });
        }
        const { decision, file } = await waitForApproval(viewId, signal);
        if (file) ctx.approvedFile = file;
        await page.clearHighlight().catch(() => {});
        if (signal.aborted) return fail({ code: 'ABORTED', message: 'Stopped.' }, 'stopped', 'Stopped while waiting for approval: not run.');
        if (decision === 'deny') {
          const error: LPError = { code: 'UNKNOWN', message: `The user DENIED this action (${req.summary}). It was not done. Do not retry it or work around it; ask the user what they want instead.` };
          send({ type: 'chat/tool', requestId, tool: { ...view, status: 'denied', approval, error } });
          return { ok: false, error };
        }
        if (moot) {
          note = 'You answered the dialog yourself';
        } else {
          // Default scope: this one action. The wider scope is the explicit second button.
          if (decision === 'approve-task' && taskScope) allowSimilar.add(similarKey);
          // Tab approvals have no confirmation dialog on the page to cover.
          if (req.level === 'sensitive' && req.reason !== 'tab-limit' && req.reason !== 'close-tabs') grant = { category: req.reason, site, summary: req.summary, remaining: 1 };
          note = decision === 'approve-task' && taskScope ? (req.reason === 'tab-limit' ? 'Approved; more tabs allowed for this task' : `Approved; similar actions on ${site} allowed for this task`) : 'Approved by you (this action only)';
        }
        send({ type: 'chat/tool', requestId, tool: { ...view, note } });
      }
    }

    // ── Execute ──
    let result: ToolResult;
    const stepNo = state.step + 1;
    if (gif.active && isAction) await gif.frame(tabs.current, `Step ${stepNo}: ${call.name} ${briefArgs(call.arguments)}`, 700);
    try {
      if (signal.aborted) throw stoppedError();
      const openedBefore = tabs.opened;
      // Waiting isn't what makes a page open a dialog: keep the action before it.
      if (isAction && tool.name !== 'wait') act.startAction(`${call.name} ${briefArgs(call.arguments)}`.trim());
      result = await tool.execute(args.value, ctx);
      if (result.ok && result.final && unconfirmedDone) result.final.unconfirmed = true;
      if (result.ok) addEvidence(evidence, tool.name, result, { args: args.value, openedTabs: tabs.opened - openedBefore });
      // Pages can open tabs on a click, so the limit can't stop those: tell the model.
      if (result.ok && isAction && tabs.opened > openedBefore) {
        const n = (await tabs.list()).filter((t) => t.owner === 'opened').length;
        if (n > settings.maxAgentTabs) result.content = `You now have ${n} tabs open (limit ${settings.maxAgentTabs}): close the ones you are done with.\n${result.content}`;
      }
      if (gif.active && isAction) await gif.frame(tabs.current, `Step ${stepNo}: ${result.ok ? (result.summary ?? 'done') : `failed: ${result.error.message}`}`, 1200);
    } catch (err) {
      const e = toLPError(err);
      if (e.code === 'ABORTED' || signal.aborted) {
        const how = tool.name === 'wait' ? 'Stopped while waiting.' : tool.name === 'ask_user' ? 'Stopped while waiting for your answer.' : 'Stopped before this action ran.';
        return fail({ code: 'ABORTED', message: 'Stopped.' }, 'stopped', how);
      }
      result = { ok: false, error: e };
    }
    loops.record(loopKey, result.ok ? result.changed : false);
    if (result.ok) creations.record(kind, result.evidence);
    if (!result.ok) return fail(result.error, 'error', note);
    send({
      type: 'chat/tool',
      requestId,
      tool: {
        ...view,
        status: signal.aborted ? 'stopped' : 'done',
        plan: result.plan,
        final: result.final,
        note: signal.aborted ? 'This action ran; stopped before the next step.' : note,
        summary: result.summary,
        content: shorten(result.content),
        thumb: result.thumb ? toDataUrl(result.thumb) : undefined,
        ...(result.file ? { file: result.file } : {}),
      },
    });
    return result;
  }
}


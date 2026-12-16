import { isLocalUrl, presetFor } from '../providers/presets';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComposeRequest } from '../background/contextMenu';
import type { Conversation } from '../shared/historyStore';
import { getRecording, stepsToText } from '../shared/recordings';
import { expandShortcut, parseSlash } from '../shared/shortcuts';
import { HistoryView } from './components/HistoryView';
import { SaveRecording } from './components/SaveRecording';
import { useOpenRun } from './hooks/useOpenRun';
import { useCompose } from './hooks/useCompose';
import { useRecordingState } from './hooks/useRecordingState';
import { useShortcuts } from './hooks/useShortcuts';
import { ErrorCallout } from '../ui/ErrorCallout';
import { Composer } from './components/Composer';
import { CommunityNotice } from './components/CommunityNotice';
import { Header } from './components/Header';
import { DialogCard } from './components/DialogCard';
import { MessageView } from './components/MessageView';
import { useOpenDialogs } from './hooks/useOpenDialogs';
import { useChat } from './hooks/useChat';
import { useModels } from './hooks/useModels';
import { useModelStatus } from './hooks/useModelStatus';
import { useTargetTab } from './hooks/useTargetTab';
import { useSiteMode } from './hooks/useSiteMode';
import { useThinkPerModel } from './hooks/useThinkPerModel';
import type { ModelStatus } from '../agent/autoContext';
import { resolveThink, thinkOptions } from '../providers/think';
import { acceptsImages } from '../agent/vision';

/** Header tooltip: what runs the model, and with how much context. */
function statusText(model: string, s: ModelStatus | null): string {
  if (!model || !s) return model;
  const n = (x: number) => x.toLocaleString('en-US');
  return [
    model,
    ...(s.runner ? [`Runner: ${s.runner}`] : []),
    s.loaded ? `Context loaded: ${n(s.loaded)} tokens` : `Context: ${n(s.numCtx)} tokens${s.runner ? ' (model not loaded yet)' : ''}`,
    ...(s.loaded && s.loaded !== s.numCtx ? [`Next request asks for ${n(s.numCtx)}${s.auto ? ' (Auto)' : ''}`] : []),
  ].join('\n');
}

export function App() {
  const { settings, models, info, error, loading, refresh, selectModel } = useModels();
  const chat = useChat();
  const { messages, busy, send, stop, clear, answer, answerUser, interrupted, resume, dismissInterrupted, closeTabs, keepTabs } = chat;
  const dialogs = useOpenDialogs();
  const shortcuts = useShortcuts();
  const recording = useRecordingState();
  const [showHistory, setShowHistory] = useState(false);
  const [mode, setModeState] = useState<'act' | 'ask'>(() => (localStorage.getItem('lp-mode') === 'ask' ? 'ask' : 'act'));
  const setMode = (m: 'act' | 'ask') => {
    setModeState(m);
    localStorage.setItem('lp-mode', m);
  };
  const [images, setImages] = useState<string[]>([]);
  const [incoming, setIncoming] = useState<{ text: string; nonce: number } | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const handlers = useMemo(() => ({ onAnswer: answer, onUserAnswer: answerUser, onCloseTabs: closeTabs, onKeepTabs: keepTabs }), [answer, answerUser, closeTabs, keepTabs]);
  const { tab, pinned, togglePin } = useTargetTab();
  const site = useSiteMode(tab?.url);
  const model = settings?.defaultModel ?? '';
  const [modelThink, setThink] = useThinkPerModel(model);
  // Last choice for this model, else the settings default, snapped to what the model supports.
  const think = info && settings ? resolveThink(info, modelThink ?? settings.thinkLevel) : undefined;
  // The model sees images itself, or a separate vision model describes them (dual-model mode).
  const vision = settings ? acceptsImages(model, info ?? undefined, settings) || Boolean(settings.visionModel && settings.visionModel !== model) : false;
  const { status, refresh: refreshStatus } = useModelStatus(settings, busy);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  /** Send, expanding "/shortcut extra" into its prompt (+ recorded steps as a guide). */
  const sendText = useCallback(
    async (text: string, screenshot: boolean, opts: { mode?: 'act' | 'ask'; images?: string[] } = {}) => {
      stick.current = true;
      const hit = parseSlash(text, shortcuts);
      let content = text;
      if (hit) {
        const rec = hit.shortcut.recordingId ? await getRecording(hit.shortcut.recordingId) : undefined;
        content = expandShortcut(hit.shortcut, hit.extra, rec ? stepsToText(rec.steps) : undefined);
      }
      const imgs = opts.images ?? images;
      setImages([]);
      setShowHistory(false);
      await send(content, { model, think, screenshot, tabId: pinned?.id, mode: opts.mode ?? mode, ...(hit ? { shortcut: hit.shortcut.name } : {}), ...(imgs.length ? { images: imgs } : {}) });
    },
    [shortcuts, images, send, model, think, pinned, mode],
  );

  // Right-click menu → prefill (or send) a Page Q&A question.
  const onCompose = useCallback(
    (req: ComposeRequest) => {
      setShowHistory(false);
      if (req.autoSend && model) void sendText(req.text, false, { mode: req.mode, images: req.images ?? [] });
      else {
        setImages(req.images ?? []);
        setMode(req.mode);
        setIncoming({ text: req.text, nonce: Date.now() });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model, sendText],
  );
  // Wait for settings: a panel opened by the menu gets the request before they load.
  useCompose(onCompose, settings !== null && settings !== undefined);

  const openRun = useCallback(
    (c: Conversation) => {
      chat.open(c);
      setShowHistory(false);
    },
    [chat.open],
  );
  useOpenRun(openRun, chat.loaded && !busy);

  // Follow the stream unless the user scrolled up to read.
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  return (
    <div className="flex h-full flex-col">
      <Header
        models={models}
        model={model}
        loading={loading}
        modelTitle={statusText(model, status)}
        onModelHover={refreshStatus}
        onModel={selectModel}
        onRefresh={() => void refresh()}
        onNewChat={() => {
          setShowHistory(false);
          clear();
        }}
        onHistory={() => setShowHistory((v) => !v)}
        site={site.host ? { host: site.host, mode: site.mode } : null}
        onSiteMode={site.setMode}
      />
      <CommunityNotice model={model} />
      {interrupted && !busy && (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs dark:border-amber-900 dark:bg-amber-950/40" data-testid="interrupted">
          <span className="min-w-0 flex-1">
            A task was interrupted at step {interrupted.step + 1}: <span className="italic [overflow-wrap:anywhere]">“{interrupted.userText.slice(0, 80)}”</span>
          </span>
          <button type="button" className="rounded-md bg-indigo-600 px-2 py-0.5 font-medium text-white" onClick={resume}>
            Resume
          </button>
          <button type="button" className="rounded-md px-2 py-0.5 text-zinc-600 hover:bg-amber-100 dark:text-zinc-400" onClick={dismissInterrupted}>
            Dismiss
          </button>
        </div>
      )}
      {chat.recorded && (
        <SaveRecording
          recording={chat.recorded}
          onDone={(name) => {
            chat.clearRecorded();
            setSavedNote(name ? `Saved as /${name}. Type /${name} to run it.` : null);
          }}
        />
      )}
      {(savedNote || chat.recordError) && (
        <div className="flex items-center gap-2 border-b border-zinc-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800 dark:border-zinc-800 dark:bg-emerald-950/40 dark:text-emerald-300" data-testid="panel-note">
          <span className="flex-1">{savedNote ?? `Could not record: ${chat.recordError}`}</span>
          <button type="button" onClick={() => setSavedNote(null)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
      {showHistory && (
        <HistoryView
          currentId={chat.conversationId}
          onOpen={openRun}
          onClose={() => setShowHistory(false)}
        />
      )}
      <div
        hidden={showHistory}
        ref={scroller}
        className="min-w-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto px-3 py-3"
        data-testid="message-list"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {error && <ErrorCallout error={error} />}
        {!error && !loading && !models.length && (
          <div className="text-zinc-500">
            No models installed. Pull one, e.g. <code className="font-mono">ollama pull qwen3:8b</code>, then
            press refresh.
          </div>
        )}
        {!messages.length && !error && models.length > 0 && (
          <div className="mt-16 text-center text-zinc-500">
            <img src="/icons/icon-48.png" alt="" className="mx-auto mb-3 h-10 w-10 opacity-90" />
            <div className="font-medium text-zinc-700 dark:text-zinc-300">WebHand</div>
            <div className="mt-1 text-xs">Ask about the page you’re on, or tell me what to do there. {settings && !isLocalUrl(settings.provider.baseUrl) ? `${model || 'The model'} runs at ${presetFor(settings.provider).label}: pages you ask about are sent there.` : `${model || 'Your local model'} runs on this machine; nothing leaves it.`}</div>
          </div>
        )}
        {messages.map((m) => (
          <MessageView key={m.id} m={m} handlers={handlers} busy={busy} />
        ))}
        {dialogs.map((d) => (
          <DialogCard key={`${d.tabId}:${d.at}`} dialog={d} onAnswer={(accept, text) => chat.answerDialog(d.tabId, d.at, accept, text)} />
        ))}
      </div>
      <Composer
        busy={busy}
        disabled={!model}
        tab={tab}
        pinned={pinned !== null}
        onTogglePin={togglePin}
        vision={vision}
        thinkOptions={thinkOptions(info ?? undefined)}
        think={think}
        onThink={setThink}
        onSend={(text, screenshot) => void sendText(text, screenshot)}
        onStop={stop}
        shortcuts={shortcuts}
        numCtx={status?.numCtx}
        mode={mode}
        onMode={setMode}
        recording={recording}
        onRecord={() => {
          if (tab?.id !== undefined) chat.startRecording(tab.id);
        }}
        onStopRecording={chat.stopRecording}
        attachments={images.length}
        onClearAttachments={() => setImages([])}
        incoming={incoming}
      />
    </div>
  );
}

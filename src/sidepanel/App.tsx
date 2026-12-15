import { useEffect, useMemo, useRef } from 'react';
import { ErrorCallout } from '../ui/ErrorCallout';
import { Composer } from './components/Composer';
import { Header } from './components/Header';
import { MessageView } from './components/MessageView';
import { useChat } from './hooks/useChat';
import { useModels } from './hooks/useModels';
import { useTargetTab } from './hooks/useTargetTab';
import { useSiteMode } from './hooks/useSiteMode';
import { useThinkPerModel } from './hooks/useThinkPerModel';
import { resolveThink, thinkOptions } from '../providers/think';
import { acceptsImages } from '../agent/vision';

export function App() {
  const { settings, models, info, error, loading, refresh, selectModel } = useModels();
  const { messages, busy, send, stop, clear, answer, answerUser, interrupted, resume, dismissInterrupted } = useChat();
  const handlers = useMemo(() => ({ onAnswer: answer, onUserAnswer: answerUser }), [answer, answerUser]);
  const { tab, pinned, togglePin } = useTargetTab();
  const site = useSiteMode(tab?.url);
  const model = settings?.defaultModel ?? '';
  const [modelThink, setThink] = useThinkPerModel(model);
  // Last choice for this model, else the settings default, snapped to what the model supports.
  const think = info && settings ? resolveThink(info, modelThink ?? settings.thinkLevel) : undefined;
  // The model sees images itself, or a separate vision model describes them (dual-model mode).
  const vision = settings ? acceptsImages(model, info ?? undefined, settings) || Boolean(settings.visionModel && settings.visionModel !== model) : false;
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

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
        onModel={selectModel}
        onRefresh={() => void refresh()}
        onNewChat={clear}
        site={site.host ? { host: site.host, mode: site.mode } : null}
        onSiteMode={site.setMode}
      />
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
      <div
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
            <div className="font-medium text-zinc-700 dark:text-zinc-300">LocalPilot</div>
            <div className="mt-1 text-xs">Ask about the page you’re on, or tell me what to do there. {model || 'Your local model'} runs on this machine; nothing leaves it.</div>
          </div>
        )}
        {messages.map((m) => (
          <MessageView key={m.id} m={m} handlers={handlers} />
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
        onSend={(text, screenshot) => {
          stick.current = true;
          void send(text, { model, think, screenshot, tabId: pinned?.id });
        }}
        onStop={stop}
      />
    </div>
  );
}

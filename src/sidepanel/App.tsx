import { useEffect, useRef } from 'react';
import { ErrorCallout } from '../ui/ErrorCallout';
import { Composer } from './components/Composer';
import { Header } from './components/Header';
import { MessageView } from './components/MessageView';
import { useChat } from './hooks/useChat';
import { useModels } from './hooks/useModels';
import { useActiveTab } from './hooks/useActiveTab';
import { resolveThink, thinkOptions } from '../providers/think';

export function App() {
  const { settings, models, info, error, loading, refresh, selectModel } = useModels();
  const { messages, busy, send, stop, clear, think: chatThink, setThink } = useChat();
  const tab = useActiveTab();
  const model = settings?.defaultModel ?? '';
  // Per-chat choice, else the settings default, snapped to what this model supports.
  const think = info && settings ? resolveThink(info, chatThink ?? settings.thinkLevel) : undefined;
  const vision = info?.capabilities?.includes('vision') ?? false;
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
      />
      <div
        ref={scroller}
        className="flex-1 space-y-4 overflow-y-auto px-3 py-3"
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
            <div className="mt-1 text-xs">Ask about the page you’re on. {model || 'Your local model'} sees its text and layout; nothing leaves this machine.</div>
          </div>
        )}
        {messages.map((m) => (
          <MessageView key={m.id} m={m} />
        ))}
      </div>
      <Composer
        busy={busy}
        disabled={!model}
        tab={tab}
        vision={vision}
        thinkOptions={thinkOptions(info ?? undefined)}
        think={think}
        onThink={setThink}
        onSend={(text, screenshot) => {
          stick.current = true;
          void send(text, { model, think, screenshot });
        }}
        onStop={stop}
      />
    </div>
  );
}

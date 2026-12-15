import { useEffect, useRef, useState } from 'react';
import { looksLikeAction, wantsScreenshot } from '../../agent/intent';
import { thinkLabel, type ThinkValue } from '../../providers/think';
import type { TabView } from '../hooks/useTargetTab';

interface Props {
  busy: boolean;
  disabled: boolean;
  tab: TabView | null;
  /** The tab is pinned (📌): the agent stays on it even when the user switches tabs. */
  pinned: boolean;
  onTogglePin: () => void;
  /** The model can see images; otherwise the screenshot toggle is disabled. */
  vision: boolean;
  thinkOptions: ThinkValue[];
  think: ThinkValue | undefined;
  onThink: (v: ThinkValue) => void;
  onSend: (text: string, screenshot: boolean) => void;
  onStop: () => void;
}

function CameraIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h1.8l1.2-1.8h5l1.2 1.8h1.8A1.5 1.5 0 0 1 17 7.5v7A1.5 1.5 0 0 1 15.5 16h-11A1.5 1.5 0 0 1 3 14.5z" strokeLinejoin="round" />
      <circle cx="10" cy="10.8" r="2.8" />
    </svg>
  );
}

export function Composer({ busy, disabled, tab, pinned, onTogglePin, vision, thinkOptions, think, onThink, onSend, onStop }: Props) {
  const [text, setText] = useState('');
  const [shot, setShot] = useState(false);
  /** The user switched the toggle by hand: stop auto-switching it for this message. */
  const manual = useRef(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  // Auto-grow up to ~8 lines.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  // Turn the screenshot on when the request is about how the page looks.
  useEffect(() => {
    if (vision && !manual.current) setShot(wantsScreenshot(text));
  }, [text, vision]);

  useEffect(() => ref.current?.focus(), []);

  const submit = () => {
    if (busy || disabled || !text.trim()) return;
    onSend(text, vision && shot);
    setText('');
    setShot(false);
    manual.current = false;
  };

  const slowThinking = (think === 'high' || think === 'xhigh' || think === 'max' || think === true) && looksLikeAction(text);
  let host = '';
  try {
    host = tab?.url ? new URL(tab.url).host : '';
  } catch {
    /* ignore */
  }

  return (
    <div className="border-t border-zinc-200 p-2 dark:border-zinc-800">
      {tab && (
        <div className="mb-1.5 flex min-w-0 items-center gap-1.5 px-1 text-[11px] text-zinc-500" title={tab.url} data-testid="tab-chip">
          {tab.favIconUrl && <img src={tab.favIconUrl} alt="" className="h-3.5 w-3.5" />}
          <span className="min-w-0 flex-1 truncate">
            {pinned ? 'Pinned tab: ' : 'Page context: '}
            <span className="text-zinc-700 dark:text-zinc-300">{tab.title || host}</span>
          </span>
          <button
            type="button"
            aria-pressed={pinned}
            aria-label="Pin this tab"
            title={pinned ? 'Unpin: follow the active tab again' : 'Pin this tab: the agent stays on it even if you switch tabs'}
            onClick={onTogglePin}
            className={`shrink-0 rounded px-1 ${pinned ? 'bg-indigo-100 dark:bg-indigo-950' : 'opacity-50 grayscale hover:opacity-100 hover:grayscale-0'}`}
          >
            📌
          </button>
        </div>
      )}
      {slowThinking && (
        <div className="mb-1.5 px-1 text-[11px] text-amber-700 dark:text-amber-400" data-testid="think-hint">
          {thinkLabel(think ?? 'high')} is slow for multi-step actions; Low recommended.
        </div>
      )}
      <div className="rounded-xl border border-zinc-300 bg-white px-2.5 py-1.5 focus-within:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900">
        <textarea
          ref={ref}
          rows={1}
          aria-label="Message"
          value={text}
          placeholder={disabled ? 'Connect a model to start…' : 'Ask about this page, or tell me what to do…'}
          className="max-h-40 min-h-[22px] w-full resize-none bg-transparent py-0.5 leading-snug focus:outline-none"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="mt-1 flex items-center gap-1.5">
          <button
            type="button"
            aria-pressed={vision && shot}
            aria-label="Attach screenshot"
            disabled={!vision}
            title={vision ? (shot ? 'Screenshot of the visible tab will be attached' : 'Attach a screenshot of the visible tab') : 'This model can’t see images. Pick a vision model in options to have screenshots described to it.'}
            onClick={() => {
              manual.current = true;
              setShot((v) => !v);
            }}
            className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] disabled:opacity-35 ${
              vision && shot ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300' : 'text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            <CameraIcon />
            {vision && shot && 'Screenshot'}
          </button>
          {thinkOptions.length > 0 && think !== undefined && (
            <label className="flex items-center gap-1 text-[11px] text-zinc-500">
              <span>Thinking</span>
              <select
                aria-label="Thinking level"
                className="rounded bg-transparent py-0.5 text-zinc-700 hover:bg-zinc-100 focus:outline-none dark:text-zinc-300 dark:hover:bg-zinc-800"
                value={String(think)}
                onChange={(e) => {
                  const v = thinkOptions.find((o) => String(o) === e.target.value);
                  if (v !== undefined) onThink(v);
                }}
              >
                {thinkOptions.map((o) => (
                  <option key={String(o)} value={String(o)}>
                    {thinkLabel(o)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex-1" />
          {busy ? (
            <button type="button" onClick={onStop} title="Stop (Alt+Shift+S)" className="rounded-lg bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">
              Stop
            </button>
          ) : (
            <button type="button" onClick={submit} disabled={disabled || !text.trim()} className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40">
              Send
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

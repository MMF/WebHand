import { useEffect, useRef, useState } from 'react';

interface Props {
  busy: boolean;
  disabled: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}

export function Composer({ busy, disabled, onSend, onStop }: Props) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);

  // Auto-grow up to ~8 lines.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  useEffect(() => ref.current?.focus(), []);

  const submit = () => {
    if (busy || disabled || !text.trim()) return;
    onSend(text);
    setText('');
  };

  return (
    <div className="border-t border-zinc-200 p-2 dark:border-zinc-800">
      <div className="flex items-end gap-2 rounded-xl border border-zinc-300 bg-white px-2.5 py-1.5 focus-within:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900">
        <textarea
          ref={ref}
          rows={1}
          value={text}
          placeholder={disabled ? 'Connect a model to start…' : 'Ask anything…'}
          className="max-h-40 min-h-[22px] flex-1 resize-none bg-transparent py-0.5 leading-snug focus:outline-none"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        {busy ? (
          <button
            type="button"
            onClick={onStop}
            title="Stop (Alt+Shift+S)"
            className="rounded-lg bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            onClick={submit}
            disabled={disabled || !text.trim()}
            className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40"
          >
            Send
          </button>
        )}
      </div>
    </div>
  );
}

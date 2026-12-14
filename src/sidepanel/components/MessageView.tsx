import { memo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ErrorCallout } from '../../ui/ErrorCallout';
import type { UIMessage } from '../hooks/useChat';

function Stats({ m }: { m: UIMessage }) {
  const parts = [m.model];
  if (m.stats?.tokensPerSecond) parts.push(`${m.stats.tokensPerSecond.toFixed(1)} tok/s`);
  if (m.stats?.completionTokens) parts.push(`${m.stats.completionTokens} tokens`);
  return <div className="mt-1 text-[11px] text-zinc-400">{parts.filter(Boolean).join(' · ')}</div>;
}

export const MessageView = memo(function MessageView({ m }: { m: UIMessage }) {
  if (m.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-indigo-600 px-3 py-2 whitespace-pre-wrap text-white">
          {m.content}
        </div>
      </div>
    );
  }
  const waiting = m.pending && !m.content && !m.thinking;
  return (
    <div className="min-w-0">
      {m.thinking && (
        <details className="mb-1.5 text-zinc-500" open={m.pending && !m.content}>
          <summary className="cursor-pointer text-xs select-none">
            {m.pending && !m.content ? 'Thinking…' : 'Thoughts'}
          </summary>
          <div className="mt-1 border-l-2 border-zinc-200 pl-2 text-xs whitespace-pre-wrap dark:border-zinc-800">
            {m.thinking}
          </div>
        </details>
      )}
      {waiting && <div className="h-4 w-4 animate-pulse rounded-full bg-zinc-300 dark:bg-zinc-700" />}
      {m.content && (
        <div className="md break-words">
          {/* react-markdown never renders raw HTML, so model output can't inject markup. */}
          <Markdown remarkPlugins={[remarkGfm]}>{m.content}</Markdown>
        </div>
      )}
      {m.error && (
        <div className="mt-1.5">
          <ErrorCallout error={m.error} />
        </div>
      )}
      {!m.pending && !m.error && <Stats m={m} />}
    </div>
  );
});

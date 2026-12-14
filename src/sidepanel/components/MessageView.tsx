import { memo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { thinkLabel } from '../../providers/think';
import type { UIMessage } from '../../shared/chat';
import { ErrorCallout } from '../../ui/ErrorCallout';
import { ContextChip } from './ContextChip';
import { ToolCard } from './ToolCard';

const formatTokens = (n: number) => (n >= 1024 ? `${Math.round(n / 1024)}K` : String(n));

function Stats({ m }: { m: UIMessage }) {
  const parts = [m.model];
  if (m.think !== undefined) parts.push(`thinking ${thinkLabel(m.think).toLowerCase()}`);
  if (m.stats?.tokensPerSecond) parts.push(`${m.stats.tokensPerSecond.toFixed(1)} tok/s`);
  if (m.stats?.completionTokens) parts.push(`${m.stats.completionTokens} tokens`);
  if (m.stats?.contextWindow) parts.push(`${formatTokens(m.stats.contextWindow)} ctx`);
  return (
    <div className="mt-1 text-[11px] text-zinc-400" title={m.stats?.contextNote}>
      {parts.filter(Boolean).join(' · ')}
    </div>
  );
}

export const MessageView = memo(function MessageView({ m }: { m: UIMessage }) {
  if (m.role === 'user') {
    return (
      <div className="flex flex-col items-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-indigo-600 px-3 py-2 whitespace-pre-wrap text-white">{m.content}</div>
        {m.context && <ContextChip context={m.context} />}
      </div>
    );
  }
  const parts = m.parts ?? [];
  const hasText = parts.some((p) => p.kind === 'text' && p.text.trim());
  const last = parts.at(-1);
  return (
    <div className="min-w-0" data-testid="assistant-message">
      {parts.map((p, i) => {
        if (p.kind === 'thinking') {
          const live = m.pending && last === p;
          return (
            <details key={i} className="mb-1.5 text-zinc-500" open={live}>
              <summary className="cursor-pointer text-xs select-none">{live ? 'Thinking…' : 'Thoughts'}</summary>
              <div className="mt-1 border-l-2 border-zinc-200 pl-2 text-xs whitespace-pre-wrap dark:border-zinc-800">{p.text}</div>
            </details>
          );
        }
        if (p.kind === 'tool') return <ToolCard key={p.tool.id} tool={p.tool} />;
        return (
          <div key={i} className="md break-words">
            {/* react-markdown never renders raw HTML, so model output can't inject markup. */}
            <Markdown remarkPlugins={[remarkGfm]}>{p.text}</Markdown>
          </div>
        );
      })}
      {m.pending && !parts.length && <div className="h-4 w-4 animate-pulse rounded-full bg-zinc-300 dark:bg-zinc-700" />}
      {m.error && (
        <div className="mt-1.5">
          <ErrorCallout error={m.error} />
        </div>
      )}
      {!m.pending && !m.error && hasText && <Stats m={m} />}
    </div>
  );
});

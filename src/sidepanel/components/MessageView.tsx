import { memo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { thinkLabel } from '../../providers/think';
import type { PlanStep, UIMessage } from '../../shared/chat';
import { ErrorCallout } from '../../ui/ErrorCallout';
import { ContextChip } from './ContextChip';
import { OpenedTabs } from './OpenedTabs';
import { ToolCard, type ToolHandlers } from './ToolCard';

/** The model's checklist (latest update_plan), kept at the top of its reply. */
function PlanView({ steps }: { steps: PlanStep[] }) {
  const done = steps.filter((s) => s.status === 'done').length;
  return (
    <div data-testid="plan" className="mb-2 rounded-lg border border-zinc-200 p-2 text-xs dark:border-zinc-800">
      <div className="mb-1 font-medium text-zinc-500">
        Plan · {done}/{steps.length}
      </div>
      <ul className="space-y-0.5">
        {steps.map((s, i) => (
          <li key={i} className={`flex gap-1.5 [overflow-wrap:anywhere] ${s.status === 'done' ? 'text-zinc-400 line-through' : s.status === 'in_progress' ? 'font-medium' : ''}`}>
            <span aria-hidden>{s.status === 'done' ? '☑' : s.status === 'in_progress' ? '▸' : '☐'}</span>
            <span>{s.title}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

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

export const MessageView = memo(function MessageView({ m, handlers, busy }: { m: UIMessage; handlers: ToolHandlers; busy: boolean }) {
  if (m.role === 'user') {
    return (
      <div className="flex min-w-0 flex-col items-end">
        {(m.shortcut || m.mode === 'ask') && (
          <div className="mb-0.5 flex gap-1 text-[10px] text-zinc-500" data-testid="message-badges">
            {m.shortcut && <span className="rounded bg-zinc-100 px-1 font-mono dark:bg-zinc-800">/{m.shortcut}</span>}
            {m.mode === 'ask' && <span className="rounded bg-sky-100 px-1 text-sky-800 dark:bg-sky-950 dark:text-sky-300">Page Q&amp;A</span>}
          </div>
        )}
        {m.shortcut ? (
          <details className="max-w-[85%] rounded-2xl rounded-br-md bg-indigo-600 px-3 py-2 text-white">
            <summary className="cursor-pointer">/{m.shortcut}</summary>
            <div className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere] text-indigo-100">{m.content}</div>
          </details>
        ) : (
          <div className="max-w-[85%] rounded-2xl rounded-br-md bg-indigo-600 px-3 py-2 whitespace-pre-wrap [overflow-wrap:anywhere] text-white">{m.content}</div>
        )}
        {m.context && <ContextChip context={m.context} />}
      </div>
    );
  }
  const parts = m.parts ?? [];
  const hasText = parts.some((p) => p.kind === 'text' && p.text.trim());
  const last = parts.at(-1);
  const hasResult = parts.some((p) => p.kind === 'tool' && p.tool.final);
  const openedTabs = m.openedTabs && <OpenedTabs tabs={m.openedTabs} busy={busy} onClose={() => handlers.onCloseTabs(m.id)} onKeep={() => handlers.onKeepTabs(m.id)} />;
  const plan = parts.flatMap((p) => (p.kind === 'tool' && p.tool.plan ? [p.tool.plan] : [])).at(-1);
  return (
    <div className="min-w-0" data-testid="assistant-message">
      {plan && <PlanView steps={plan} />}
      {parts.map((p, i) => {
        if (p.kind === 'thinking') {
          const live = m.pending && last === p;
          return (
            <details key={i} className="mb-1.5 text-zinc-500" open={live}>
              <summary className="cursor-pointer text-xs select-none">{live ? 'Thinking…' : 'Thoughts'}</summary>
              <div className="mt-1 border-l-2 border-zinc-200 pl-2 text-xs whitespace-pre-wrap [overflow-wrap:anywhere] dark:border-zinc-800">{p.text}</div>
            </details>
          );
        }
        if (p.kind === 'tool') {
          if (p.tool.name === 'update_plan' && p.tool.status === 'done') return null; // shown as the checklist
          return <ToolCard key={p.tool.id} tool={p.tool} onAnswer={handlers.onAnswer} onUserAnswer={handlers.onUserAnswer} footer={openedTabs} />;
        }
        return (
          <div key={i} className="md min-w-0 [overflow-wrap:anywhere]">
            {/* react-markdown never renders raw HTML, so model output can't inject markup. */}
            <Markdown remarkPlugins={[remarkGfm]}>{p.text}</Markdown>
          </div>
        );
      })}
      {m.pending && !parts.length && <div className="h-4 w-4 animate-pulse rounded-full bg-zinc-300 dark:bg-zinc-700" />}
      {m.injection && (
        <div className="my-1.5 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs dark:border-amber-900 dark:bg-amber-950/40" data-testid="injection-notice">
          <div className="font-semibold">⚠ {m.injection.site || 'This page'} tried to instruct WebHand</div>
          <div className="mt-0.5 [overflow-wrap:anywhere]" dir="auto">
            The page contains: “{m.injection.text}”. That is page content, not a request from you.
          </div>
        </div>
      )}
      {m.error && (
        <div className="mt-1.5">
          <ErrorCallout error={m.error} />
        </div>
      )}
      {!hasResult && openedTabs}
      {!m.pending && !m.error && (hasText || hasResult) && <Stats m={m} />}
    </div>
  );
});

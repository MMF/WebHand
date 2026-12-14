import type { ToolCallView } from '../../shared/chat';

const argsText = (args: Record<string, unknown>) => {
  const entries = Object.entries(args);
  return entries.length ? entries.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ') : '';
};

export function ToolCard({ tool }: { tool: ToolCallView }) {
  const icon = tool.status === 'running' ? '◌' : tool.status === 'error' ? '✕' : '✓';
  const color = tool.status === 'error' ? 'text-red-600 dark:text-red-400' : tool.status === 'running' ? 'text-amber-600 animate-pulse' : 'text-emerald-600 dark:text-emerald-400';
  return (
    <details className="group my-1.5 rounded-lg border border-zinc-200 bg-zinc-50 text-xs dark:border-zinc-800 dark:bg-zinc-900/60" data-testid="tool-card">
      <summary className="flex cursor-pointer items-center gap-2 px-2.5 py-1.5 select-none">
        <span className={`font-mono ${color}`}>{icon}</span>
        <span className="font-mono font-medium">{tool.name}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-zinc-500">{argsText(tool.args)}</span>
        {tool.thumb && <img src={tool.thumb} alt="" className="h-6 rounded border border-zinc-200 dark:border-zinc-700" />}
      </summary>
      <div className="space-y-2 border-t border-zinc-200 px-2.5 py-2 dark:border-zinc-800">
        {tool.summary && <div className="text-zinc-600 dark:text-zinc-400">{tool.summary}</div>}
        {tool.error && <div className="text-red-700 dark:text-red-300">{tool.error.message}</div>}
        {tool.thumb && (
          <a href={tool.thumb} target="_blank" rel="noreferrer">
            <img src={tool.thumb} alt="Screenshot" className="w-full rounded border border-zinc-200 dark:border-zinc-700" />
          </a>
        )}
        {tool.content && (
          <pre className="max-h-64 overflow-auto rounded bg-white p-2 font-mono text-[11px] whitespace-pre-wrap dark:bg-zinc-950">{tool.content}</pre>
        )}
      </div>
    </details>
  );
}

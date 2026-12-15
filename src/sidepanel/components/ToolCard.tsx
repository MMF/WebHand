import { useState, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { RETRY, type ApprovalDecision, type ToolCallView, type UploadedFile } from '../../shared/chat';

export interface ToolHandlers {
  onAnswer: (id: string, d: ApprovalDecision, file?: UploadedFile) => void;
  onUserAnswer: (id: string, text: string) => void;
  /** The tabs a finished task left open. */
  onCloseTabs: (requestId: string) => void;
  onKeepTabs: (requestId: string) => void;
}

const MAX_UPLOAD = 25 * 1024 * 1024;

async function readFile(f: File): Promise<UploadedFile> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { name: f.name, type: f.type, size: f.size, data: btoa(bin) };
}

const argsText = (args: Record<string, unknown>) => {
  const entries = Object.entries(args);
  return entries.length ? entries.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ') : '';
};

const STATUS: Record<ToolCallView['status'], { icon: string; color: string; label: string }> = {
  running: { icon: '◌', color: 'text-amber-600 animate-pulse', label: 'running' },
  done: { icon: '✓', color: 'text-emerald-600 dark:text-emerald-400', label: 'done' },
  error: { icon: '✕', color: 'text-red-600 dark:text-red-400', label: 'failed' },
  'awaiting-approval': { icon: '?', color: 'text-amber-600', label: 'needs approval' },
  'awaiting-user': { icon: '?', color: 'text-indigo-600', label: 'waiting for you' },
  denied: { icon: '⊘', color: 'text-zinc-500', label: 'denied' },
  stopped: { icon: '■', color: 'text-zinc-500', label: 'stopped' },
  skipped: { icon: '–', color: 'text-zinc-400', label: 'not run' },
};

const REASON: Record<string, string> = {
  delete: 'Delete',
  share: 'Share',
  move: 'Move',
  'send-message': 'Send a message',
  purchase: 'Purchase',
  payment: 'Payment',
  download: 'Download',
  password: 'Password',
  'run-js': 'Run JavaScript',
  upload: 'Upload a file',
  change: 'Change data',
  'tab-limit': 'Tab limit',
  'close-tabs': 'Close tabs',
  'site-permission': 'Site permission',
};

function ApprovalPanel({ tool, onAnswer }: { tool: ToolCallView; onAnswer: ToolHandlers['onAnswer'] }) {
  const a = tool.approval;
  const [file, setFile] = useState<UploadedFile | null>(null);
  const [fileError, setFileError] = useState('');
  if (!a) return null;
  const sensitive = a.level === 'sensitive';
  const aboutTabs = a.reason === 'tab-limit' || a.reason === 'close-tabs';
  return (
    <div
      role="alertdialog"
      aria-label="Approve action"
      data-testid="approval"
      className={`my-1.5 rounded-lg border p-2.5 text-xs ${sensitive ? 'border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/40' : 'border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40'}`}
    >
      <div className="mb-1 font-semibold">
        {sensitive ? '⚠ ' : ''}
        {REASON[a.reason] ?? a.reason} · approval needed
      </div>
      <div className="mb-1 [overflow-wrap:anywhere]" data-testid="approval-summary">
        {a.summary}
      </div>
      <div className="mb-2 text-zinc-500">
        {a.site && !aboutTabs && <>On {a.site}. </>}
        {tool.args.ref !== undefined ? 'The target is highlighted on the page.' : ''}
        {aboutTabs ? 'Approve covers this one time.' : sensitive ? ' Sensitive actions always ask, whatever the site setting. Approve covers this action and its confirmation dialog, if one comes next.' : ' Approve covers this action only.'}
      </div>
      {a.injection && (
        <div className="mb-2 font-medium text-red-700 dark:text-red-300" data-testid="approval-injection">
          A page in this task contains text that tries to instruct WebHand. Approve only if you asked for this yourself.
        </div>
      )}
      {a.needsFile && (
        <div className="mb-2">
          <div className="mb-1">
            Pick the file to upload: <span className="italic">{a.needsFile.hint}</span>
          </div>
          <input
            type="file"
            aria-label="File to upload"
            className="w-full text-[11px]"
            onChange={(e) => {
              const f = e.target.files?.[0];
              setFile(null);
              setFileError('');
              if (!f) return;
              if (f.size > MAX_UPLOAD) return setFileError('Files over 25 MB are not supported.');
              void readFile(f).then(setFile, () => setFileError('Could not read that file.'));
            }}
          />
          {fileError && <div className="mt-1 text-red-700 dark:text-red-300">{fileError}</div>}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          disabled={Boolean(a.needsFile) && !file}
          className="rounded-md bg-indigo-600 px-2.5 py-1 font-medium text-white disabled:opacity-40"
          onClick={() => onAnswer(a.id, 'approve', file ?? undefined)}
        >
          {a.needsFile ? 'Upload' : 'Approve'}
        </button>
        {a.allowTask && (
          <button type="button" className="rounded-md border border-zinc-300 px-2.5 py-1 dark:border-zinc-700" onClick={() => onAnswer(a.id, 'approve-task')}>
            {aboutTabs ? 'Allow more tabs for this task' : 'Allow similar actions on this site for this task'}
          </button>
        )}
        <button type="button" className="rounded-md border border-zinc-300 px-2.5 py-1 dark:border-zinc-700" onClick={() => onAnswer(a.id, 'deny')}>
          Deny
        </button>
      </div>
    </div>
  );
}

function QuestionPanel({ tool, onUserAnswer }: { tool: ToolCallView; onUserAnswer: ToolHandlers['onUserAnswer'] }) {
  const q = tool.question;
  const [text, setText] = useState('');
  if (!q) return null;
  const submit = (v: string) => v.trim() && onUserAnswer(q.id, v.trim());
  return (
    <div role="dialog" aria-label="Question from WebHand" data-testid="question" className="my-1.5 rounded-lg border border-indigo-300 bg-indigo-50 p-2.5 text-xs dark:border-indigo-900 dark:bg-indigo-950/40">
      <div className="mb-2 font-medium [overflow-wrap:anywhere]">{q.question}</div>
      {q.options && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {q.options.map((o) => (
            <button key={o} type="button" className="rounded-md border border-indigo-300 bg-white px-2.5 py-1 dark:border-indigo-800 dark:bg-zinc-900" onClick={() => submit(o)}>
              {o}
            </button>
          ))}
        </div>
      )}
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <input aria-label="Your answer" className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900" value={text} onChange={(e) => setText(e.target.value)} placeholder={q.options ? 'Or type an answer…' : 'Type your answer…'} />
        <button type="submit" className="rounded-md bg-indigo-600 px-2.5 py-1 font-medium text-white">
          Reply
        </button>
      </form>
    </div>
  );
}

/** done: the task's result card. */
function ResultCard({ final, footer }: { final: NonNullable<ToolCallView['final']>; footer?: ReactNode }) {
  return (
    <div data-testid="result-card" className="my-2 rounded-lg border border-emerald-300 bg-emerald-50 p-2.5 dark:border-emerald-900 dark:bg-emerald-950/30">
      <div className="mb-1 text-[11px] font-semibold text-emerald-700 uppercase dark:text-emerald-400">✓ Task complete</div>
      <div className="md min-w-0 [overflow-wrap:anywhere]">
        <Markdown remarkPlugins={[remarkGfm]}>{final.summary}</Markdown>
      </div>
      {final.result && (
        <div className="md mt-2 min-w-0 border-t border-emerald-200 pt-2 [overflow-wrap:anywhere] dark:border-emerald-900">
          <Markdown remarkPlugins={[remarkGfm]}>{final.result}</Markdown>
        </div>
      )}
      {footer}
    </div>
  );
}

export function ToolCard({ tool, onAnswer, onUserAnswer, footer }: { tool: ToolCallView; footer?: ReactNode } & Pick<ToolHandlers, 'onAnswer' | 'onUserAnswer'>) {
  const retry = tool.name === RETRY;
  const st = retry ? { icon: '↻', color: 'text-amber-600', label: 'retried' } : STATUS[tool.status];
  if (tool.final) return <ResultCard final={tool.final} footer={footer} />;
  return (
    <div data-testid="tool-card" data-status={tool.status} data-tool={tool.name}>
      <details className="group my-1.5 min-w-0 rounded-lg border border-zinc-200 bg-zinc-50 text-xs dark:border-zinc-800 dark:bg-zinc-900/60">
        <summary className="flex min-w-0 cursor-pointer items-center gap-2 px-2.5 py-1.5 select-none">
          <span className={`font-mono ${st.color}`} title={st.label}>
            {st.icon}
          </span>
          {!retry && <span className="font-mono font-medium">{tool.name}</span>}
          <span className="min-w-0 flex-1 truncate font-mono text-zinc-500">{tool.summary ?? argsText(tool.args)}</span>
          {tool.status !== 'done' && tool.status !== 'running' && <span className="shrink-0 text-[10px] text-zinc-500 uppercase">{st.label}</span>}
          {tool.thumb && <img src={tool.thumb} alt="" className="h-6 rounded border border-zinc-200 dark:border-zinc-700" />}
        </summary>
        <div className="min-w-0 space-y-2 border-t border-zinc-200 px-2.5 py-2 dark:border-zinc-800">
          <div className="font-mono text-zinc-500 [overflow-wrap:anywhere]">{argsText(tool.args)}</div>
          {tool.note && <div className="text-zinc-600 dark:text-zinc-400">{tool.note}</div>}
          {tool.error && <div className="text-red-700 [overflow-wrap:anywhere] dark:text-red-300">{tool.error.message}</div>}
          {tool.thumb && (
            <a href={tool.thumb} target="_blank" rel="noreferrer">
              <img src={tool.thumb} alt="Screenshot" className="w-full rounded border border-zinc-200 dark:border-zinc-700" />
            </a>
          )}
          {tool.content && (
            <pre className="max-h-64 overflow-x-hidden overflow-y-auto rounded bg-white p-2 font-mono text-[11px] whitespace-pre-wrap [overflow-wrap:anywhere] dark:bg-zinc-950">{tool.content}</pre>
          )}
        </div>
      </details>
      {tool.file && (
        <div className="mb-1.5 flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 p-2 text-xs dark:border-indigo-900 dark:bg-indigo-950/40" data-testid="tool-file">
          {tool.file.dataUrl.startsWith('data:image/') && <img src={tool.file.dataUrl} alt="Recording preview" className="h-14 rounded border border-indigo-200 dark:border-indigo-800" />}
          <a href={tool.file.dataUrl} download={tool.file.name} className="font-medium text-indigo-700 hover:underline dark:text-indigo-300">
            ⬇ Download {tool.file.name}
          </a>
        </div>
      )}
      {tool.note && tool.status !== 'awaiting-approval' && <div className="-mt-1 mb-1 pl-2.5 text-[11px] text-zinc-500" data-testid="tool-note">{tool.note}</div>}
      {tool.status === 'awaiting-approval' && <ApprovalPanel tool={tool} onAnswer={onAnswer} />}
      {tool.status === 'awaiting-user' && <QuestionPanel tool={tool} onUserAnswer={onUserAnswer} />}
      {tool.answer !== undefined && <div className="-mt-1 mb-1 pl-2.5 text-[11px] text-zinc-500">You answered: {tool.answer}</div>}
    </div>
  );
}

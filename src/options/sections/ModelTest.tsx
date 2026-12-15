import { useEffect, useState } from 'react';
import type { CheckStatus } from '../../agent/modelTest';
import { rpc } from '../../shared/messages';
import { getModelTests, onModelTests, testScore, type ModelTestRun } from '../../shared/modelTests';
import type { Settings } from '../../shared/settings';
import { btn } from '../ui';

const MARK: Record<CheckStatus, { icon: string; label: string; color: string }> = {
  waiting: { icon: '–', label: 'not run', color: 'text-zinc-400' },
  running: { icon: '◌', label: 'running', color: 'animate-pulse text-amber-600' },
  pass: { icon: '✓', label: 'passed', color: 'text-emerald-600 dark:text-emerald-400' },
  fail: { icon: '✕', label: 'failed', color: 'text-red-600 dark:text-red-400' },
  skip: { icon: '–', label: 'does not apply', color: 'text-zinc-400' },
};

/** "Test model for agent use": starts the test in the worker and shows its progress. */
export function ModelTest({ settings }: { settings: Settings }) {
  const [tests, setTests] = useState<Record<string, ModelTestRun>>({});
  useEffect(() => {
    void getModelTests().then(setTests);
    return onModelTests(setTests);
  }, []);
  const model = settings.defaultModel;
  const run = tests[model];
  const running = run?.state === 'running';
  const score = run && testScore(run);
  return (
    <div data-testid="model-test">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={btn.secondary} disabled={!model} onClick={() => void (running ? rpc('models/stopTest', {}) : rpc('models/test', { settings }))}>
          {running ? 'Stop test' : 'Test model for agent use'}
        </button>
        <span className="text-xs text-zinc-500 dark:text-zinc-400" aria-live="polite" data-testid="model-test-status">
          {!run
            ? 'Five quick checks with the model above. The first one may wait for the model to load.'
            : running
              ? 'Testing…'
              : `${run.state === 'stopped' ? 'Stopped. ' : ''}${score?.passed} of ${score?.total} passed${run.tokensPerSecond ? ` · ${run.tokensPerSecond.toFixed(1)} tok/s` : ''} · ${new Date(run.startedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`}
        </span>
      </div>
      {run && (
        <ul className="mt-4 space-y-2">
          {run.checks.map((c) => (
            <li key={c.id} className="flex gap-2.5" data-check={c.id} data-status={c.status}>
              <span aria-label={MARK[c.status].label} role="img" className={`w-4 shrink-0 text-center ${MARK[c.status].color}`}>
                {MARK[c.status].icon}
              </span>
              <span className="min-w-0">
                <span className="font-medium">{c.label}</span>
                {c.detail && <span className="block text-xs [overflow-wrap:anywhere] text-zinc-500 dark:text-zinc-400">{c.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

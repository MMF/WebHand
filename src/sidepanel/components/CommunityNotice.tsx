import { useState } from 'react';
import { openOptions } from '../../shared/messages';
import { isCommunityModel } from '../../shared/modelTests';

const KEY = 'community-notice-seen';
const seen = (): string[] => JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[];

/** Shown once per community model, until the user closes it or goes to the test. */
export function CommunityNotice({ model }: { model: string }) {
  const [, redraw] = useState(0);
  if (!isCommunityModel(model) || seen().includes(model)) return null;
  const close = () => {
    localStorage.setItem(KEY, JSON.stringify([...seen(), model]));
    redraw((n) => n + 1);
  };
  return (
    <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs dark:border-amber-900 dark:bg-amber-950/40" data-testid="community-notice">
      <span className="min-w-0 flex-1">Community model. Tool calling may be less reliable; run the model test first.</span>
      <button
        type="button"
        className="shrink-0 rounded-md bg-indigo-600 px-2 py-0.5 font-medium text-white"
        onClick={() => {
          close();
          openOptions('models');
        }}
      >
        Open model test
      </button>
      <button type="button" aria-label="Dismiss" onClick={close}>
        ✕
      </button>
    </div>
  );
}

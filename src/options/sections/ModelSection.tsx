import { THINK_LEVELS, thinkLabel, type ThinkValue } from '../../providers/think';
import type { ModelInfo } from '../../providers/types';
import type { Settings } from '../../shared/settings';
import { Field, input } from '../ui';

interface Props {
  draft: Settings;
  models: ModelInfo[];
  onChange: (patch: Partial<Settings>) => void;
}

function ModelSelect({ value, models, onChange, allowNone }: { value: string; models: ModelInfo[]; onChange: (v: string) => void; allowNone?: string }) {
  const known = models.some((m) => m.id === value);
  return (
    <select className={input} value={value} onChange={(e) => onChange(e.target.value)}>
      {allowNone !== undefined && <option value="">{allowNone}</option>}
      {!known && value && <option value={value}>{value}</option>}
      {!known && !value && allowNone === undefined && (
        <option value="">{models.length ? 'Choose a model' : 'Test the connection to list models'}</option>
      )}
      {models.map((m) => (
        <option key={m.id} value={m.id}>
          {m.id}
        </option>
      ))}
    </select>
  );
}

function NumberField({ label, hint, value, min, max, step, onChange }: { label: string; hint?: string; value: number; min: number; max: number; step: number; onChange: (n: number) => void }) {
  return (
    <Field label={label} hint={hint}>
      <input
        className={input}
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const n = e.target.valueAsNumber;
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
        }}
      />
    </Field>
  );
}

export function ModelSection({ draft, models, onChange }: Props) {
  const visionModels = models.filter((m) => !m.capabilities || m.capabilities.includes('vision'));
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Default model" hint="Drives chat and the agent. Pick one with tool support.">
        <ModelSelect value={draft.defaultModel} models={models} onChange={(defaultModel) => onChange({ defaultModel })} />
      </Field>
      <Field label="Vision model" hint="Optional. Used for screenshots in dual-model mode (phase 5).">
        <ModelSelect value={draft.visionModel} models={visionModels} allowNone="None" onChange={(visionModel) => onChange({ visionModel })} />
      </Field>
      <NumberField label="Temperature" hint="Lower is more deterministic. 0.1–0.3 suits agents." value={draft.temperature} min={0} max={2} step={0.1} onChange={(temperature) => onChange({ temperature })} />
      <NumberField label="Context window (num_ctx)" hint="Tokens. Larger uses more memory." value={draft.numCtx} min={2048} max={262144} step={1024} onChange={(numCtx) => onChange({ numCtx })} />
      <Field label="Default thinking level" hint="For new chats; snapped to what each model supports. Change per chat in the panel.">
        <select
          className={input}
          value={String(draft.thinkLevel)}
          onChange={(e) => {
            const all: ThinkValue[] = [false, true, ...THINK_LEVELS];
            const v = all.find((o) => String(o) === e.target.value);
            if (v !== undefined) onChange({ thinkLevel: v });
          }}
        >
          {([false, ...THINK_LEVELS] as ThinkValue[]).map((o) => (
            <option key={String(o)} value={String(o)}>
              {thinkLabel(o)}
            </option>
          ))}
        </select>
      </Field>
      <NumberField label="Page context size (chars)" hint="Outline of the current page sent with each message." value={draft.pageContextChars} min={1000} max={100000} step={1000} onChange={(pageContextChars) => onChange({ pageContextChars })} />
      <label className="flex items-center gap-2 sm:col-span-2">
        <input type="checkbox" checked={draft.autoPageContext} onChange={(e) => onChange({ autoPageContext: e.target.checked })} />
        <span>Attach the current page (URL, title, outline) to every message</span>
      </label>
      <NumberField label="Max agent steps" value={draft.maxSteps} min={1} max={200} step={1} onChange={(maxSteps) => onChange({ maxSteps })} />
      <NumberField label="Screenshot max width (px)" value={draft.screenshotMaxWidth} min={320} max={3840} step={64} onChange={(screenshotMaxWidth) => onChange({ screenshotMaxWidth })} />
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={draft.showCursor} onChange={(e) => onChange({ showCursor: e.target.checked })} />
        <span>Show the agent's cursor on the page</span>
      </label>
      <Field label="Cursor speed" hint="How long the cursor glides before each click.">
        <select className={input} value={draft.cursorSpeed} disabled={!draft.showCursor} onChange={(e) => onChange({ cursorSpeed: e.target.value as Settings['cursorSpeed'] })} aria-label="Cursor speed">
          <option value="slow">Slow (easy to follow)</option>
          <option value="normal">Normal</option>
          <option value="fast">Fast</option>
        </select>
      </Field>
    </div>
  );
}

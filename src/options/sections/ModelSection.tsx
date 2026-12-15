import { THINK_LEVELS, thinkLabel, type ThinkValue } from '../../providers/think';
import type { ModelInfo } from '../../providers/types';
import type { Settings } from '../../shared/settings';
import { detectedVision } from '../../agent/vision';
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

/** "Accepts images": Auto (what the server reports) / Yes / No, per model. */
function ImagesOverride({ model, draft, models, onChange }: { model: string; draft: Settings; models: ModelInfo[]; onChange: (patch: Partial<Settings>) => void }) {
  if (!model) return null;
  const detected = detectedVision(models.find((m) => m.id === model));
  const value = draft.visionOverrides[model] ?? 'auto';
  return (
    <label className="mt-1 flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
      <span>Accepts images:</span>
      <select
        className="rounded border border-zinc-300 bg-transparent px-1 py-0.5 dark:border-zinc-700"
        aria-label={`Accepts images: ${model}`}
        value={value}
        onChange={(e) => onChange({ visionOverrides: { ...draft.visionOverrides, [model]: e.target.value as 'auto' | 'yes' | 'no' } })}
      >
        <option value="auto">Auto ({detected === undefined ? 'not reported: treated as no' : detected ? 'detected: yes' : 'detected: no'})</option>
        <option value="yes">Yes</option>
        <option value="no">No</option>
      </select>
    </label>
  );
}

export function ModelSection({ draft, models, onChange }: Props) {
  const visionModels = models.filter((m) => !m.capabilities || m.capabilities.includes('vision') || draft.visionOverrides[m.id] === 'yes');
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div>
        <Field label="Default model" hint="Drives chat and the agent. Pick one with tool support.">
          <ModelSelect value={draft.defaultModel} models={models} onChange={(defaultModel) => onChange({ defaultModel })} />
        </Field>
        <ImagesOverride model={draft.defaultModel} draft={draft} models={models} onChange={onChange} />
      </div>
      <div>
        <Field label="Vision model" hint="Optional. When the chat model can't see images, this one describes screenshots for it (dual-model mode).">
          <ModelSelect value={draft.visionModel} models={visionModels} allowNone="None" onChange={(visionModel) => onChange({ visionModel })} />
        </Field>
        <ImagesOverride model={draft.visionModel} draft={draft} models={models} onChange={onChange} />
      </div>
      <NumberField label="Temperature" hint="Lower is more deterministic. 0.1–0.3 suits agents." value={draft.temperature} min={0} max={2} step={0.1} onChange={(temperature) => onChange({ temperature })} />
      <NumberField label="Context window (num_ctx)" hint="Tokens. Ollama loads the model with this window (more uses more memory); for hosted APIs it caps how much of each page and history is sent (and billed)." value={draft.numCtx} min={2048} max={262144} step={1024} onChange={(numCtx) => onChange({ numCtx })} />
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
      <NumberField label="Max agent steps" value={draft.maxSteps} min={1} max={2000} step={1} onChange={(maxSteps) => onChange({ maxSteps })} />
      <NumberField label="Max agent tabs" hint="Tabs WebHand may have open at once. It asks you before going over." value={draft.maxAgentTabs} min={1} max={2000} step={1} onChange={(maxAgentTabs) => onChange({ maxAgentTabs: Math.round(maxAgentTabs) })} />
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

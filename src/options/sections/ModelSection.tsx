import { THINK_LEVELS, thinkLabel, type ThinkValue } from '../../providers/think';
import type { ModelInfo } from '../../providers/types';
import type { Settings } from '../../shared/settings';
import { detectedVision } from '../../agent/vision';
import { AUTO_MAX } from '../../agent/autoContext';
import { Card, Field, input, NumberRow, Rows, SelectRow, SwitchRow } from '../ui';
import { ModelTest } from './ModelTest';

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

/** "Accepts images": Auto (what the server reports) / Yes / No, per model. */
function ImagesOverride({ model, draft, models, onChange }: { model: string; draft: Settings; models: ModelInfo[]; onChange: (patch: Partial<Settings>) => void }) {
  if (!model) return null;
  const detected = detectedVision(models.find((m) => m.id === model));
  const value = draft.visionOverrides[model] ?? 'auto';
  return (
    <label className="mt-2 flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
      <span>Accepts images:</span>
      <select
        className="rounded-md border border-zinc-300 bg-transparent px-1.5 py-0.5 dark:border-zinc-700"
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
    <>
      <Card title="Models">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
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
        </div>
      </Card>
      <Card title="Model test">
        <Rows>
          <ModelTest settings={draft} />
          <SwitchRow
            label="Test automatically"
            hint="Each time you switch to another one. Only for models on your own computer or network; a task you start stops the test."
            checked={draft.autoModelTest}
            onChange={(autoModelTest) => onChange({ autoModelTest })}
          />
        </Rows>
      </Card>
      <Card title="Generation">
        <Rows>
          <SelectRow
            label="Default thinking level"
            hint="For new chats; snapped to what each model supports. Change per chat in the panel."
            value={String(draft.thinkLevel)}
            onChange={(value) => {
              const all: ThinkValue[] = [false, true, ...THINK_LEVELS];
              const v = all.find((o) => String(o) === value);
              if (v !== undefined) onChange({ thinkLevel: v });
            }}
          >
            {([false, ...THINK_LEVELS] as ThinkValue[]).map((o) => (
              <option key={String(o)} value={String(o)}>
                {thinkLabel(o)}
              </option>
            ))}
          </SelectRow>
          <NumberRow label="Temperature" hint="Lower is more deterministic. 0.1–0.3 suits agents." value={draft.temperature} min={0} max={2} step={0.1} onChange={(temperature) => onChange({ temperature })} />
          <SelectRow
            label="Context size"
            hint={`Auto uses the most the model supports, up to ${AUTO_MAX.toLocaleString('en-US')} tokens, and less if it would not fit in this computer's memory.`}
            value={draft.numCtxAuto ? 'auto' : 'manual'}
            onChange={(v) => onChange({ numCtxAuto: v === 'auto' })}
          >
            <option value="auto">Auto</option>
            <option value="manual">Set it myself</option>
          </SelectRow>
          {!draft.numCtxAuto && (
          <NumberRow label="Context window (num_ctx)" hint="Tokens. Below 32768, long tasks may fail. Ollama loads the model with this window (more uses more memory); for hosted APIs it caps how much of each page and history is sent (and billed)." value={draft.numCtx} min={2048} max={262144} step={1024} onChange={(numCtx) => onChange({ numCtx })} />
          )}
        </Rows>
      </Card>
    </>
  );
}

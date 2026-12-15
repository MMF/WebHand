import type { Settings } from '../../shared/settings';
import { Card, NumberRow, Rows, SelectRow, SwitchRow } from '../ui';

/** What the agent reads, its limits, and its cursor. */
export function AgentSection({ draft, onChange }: { draft: Settings; onChange: (patch: Partial<Settings>) => void }) {
  return (
    <>
      <Card title="Limits">
        <Rows>
          <NumberRow label="Max agent steps" hint="A task stops after this many steps. Each step is at least one model call." value={draft.maxSteps} min={1} max={2000} step={1} onChange={(n) => onChange({ maxSteps: Math.round(n) })} />
          <NumberRow label="Max agent tabs" hint="Tabs WebHand may have open at once. It asks you before going over." value={draft.maxAgentTabs} min={1} max={2000} step={1} onChange={(n) => onChange({ maxAgentTabs: Math.round(n) })} />
        </Rows>
      </Card>
      <Card title="Reading pages">
        <Rows>
          <SwitchRow label="Attach the current page to every message" hint="Its URL, title and outline." checked={draft.autoPageContext} onChange={(autoPageContext) => onChange({ autoPageContext })} />
          <NumberRow label="Page context size" hint="Characters of the page outline sent with each message." value={draft.pageContextChars} min={1000} max={100000} step={1000} onChange={(pageContextChars) => onChange({ pageContextChars })} />
          <NumberRow label="Screenshot max width" hint="Pixels. Larger screenshots are scaled down before the model sees them." value={draft.screenshotMaxWidth} min={320} max={3840} step={64} onChange={(screenshotMaxWidth) => onChange({ screenshotMaxWidth })} />
        </Rows>
      </Card>
      <Card title="Cursor">
        <Rows>
          <SwitchRow label="Show the agent's cursor on the page" checked={draft.showCursor} onChange={(showCursor) => onChange({ showCursor })} />
          <SelectRow label="Cursor speed" hint="How long the cursor glides before each click." value={draft.cursorSpeed} disabled={!draft.showCursor} onChange={(v) => onChange({ cursorSpeed: v as Settings['cursorSpeed'] })}>
            <option value="slow">Slow (easy to follow)</option>
            <option value="normal">Normal</option>
            <option value="fast">Fast</option>
          </SelectRow>
        </Rows>
      </Card>
    </>
  );
}

import { CHECKS, runModelTest, type Check } from '../agent/modelTest';
import { resolveContext } from '../agent/autoContext';
import { acceptsImages } from '../agent/vision';
import { createProvider } from '../providers';
import { isLocalUrl } from '../providers/presets';
import { resolveThink } from '../providers/think';
import { getModelTests, MODEL_TESTS_KEY, type ModelTestRun } from '../shared/modelTests';
import { withDefaults, type Settings } from '../shared/settings';
import { Toolset } from '../agent/toolset';
import { OPT_IN_TOOLS, TOOLS, toolSpecs } from '../tools/registry';
import { base64FromBytes } from './images';

let current: AbortController | null = null;
let writes: Promise<void> = Promise.resolve();

function store(run: ModelTestRun): Promise<void> {
  const copy = structuredClone(run);
  writes = writes
    .then(async () => {
      const newest = Object.values({ ...(await getModelTests()), [copy.model]: copy }).sort((a, b) => b.startedAt - a.startedAt);
      await chrome.storage.local.set({ [MODEL_TESTS_KEY]: Object.fromEntries(newest.slice(0, 20).map((r) => [r.model, r])) });
    })
    .catch(() => {});
  return writes;
}

const unfinished = (c: Check): Check => (c.status === 'running' || c.status === 'waiting' ? { id: c.id, label: c.label, status: 'waiting' } : c);

/** A worker that was restarted has no test running: one still marked so was cut off. */
void getModelTests().then(async (tests) => {
  for (const t of Object.values(tests)) if (t.state === 'running' && !current) await store({ ...t, state: 'stopped', checks: t.checks.map(unfinished) });
});

/** A blue triangle and a number: easy for any vision model, impossible to guess. */
async function testImage(): Promise<string> {
  const c = new OffscreenCanvas(480, 320);
  const g = c.getContext('2d');
  if (!g) throw new Error('No canvas');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 480, 320);
  g.fillStyle = '#1d4ed8';
  g.beginPath();
  g.moveTo(120, 60);
  g.lineTo(210, 230);
  g.lineTo(30, 230);
  g.fill();
  g.fillStyle = '#111';
  g.font = 'bold 72px sans-serif';
  g.fillText('4827', 250, 180);
  return base64FromBytes(new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer()));
}

/** The user's own tasks come first: they share the model. */
export function stopModelTest(): void {
  current?.abort();
  current = null;
}

export async function testModel(settings: Settings): Promise<void> {
  stopModelTest();
  const ctrl = new AbortController();
  current = ctrl;
  const model = settings.defaultModel;
  const run: ModelTestRun = { model, state: 'running', startedAt: Date.now(), checks: CHECKS.map((c) => ({ ...c, status: 'waiting' })) };
  await store(run);
  // Extension API calls keep the service worker alive while the model loads and works.
  const keepAlive = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
  try {
    const provider = createProvider(settings.provider);
    const { info, numCtx } = await resolveContext(provider, model, settings);
    const { tokensPerSecond } = await runModelTest({
      provider,
      model,
      info,
      numCtx,
      think: resolveThink(info, settings.thinkLevel),
      vision: acceptsImages(model, info, settings),
      agentTools: toolSpecs(new Toolset(settings.allowRunJs ? TOOLS : TOOLS.filter((t) => !OPT_IN_TOOLS.has(t.name))).offered()),
      image: testImage,
      signal: ctrl.signal,
      onCheck: (id, status, detail) => {
        run.checks = run.checks.map((c) => (c.id === id ? { id, label: c.label, status, ...(detail ? { detail } : {}) } : c));
        void store(run);
      },
    });
    run.state = 'done';
    if (tokensPerSecond) run.tokensPerSecond = tokensPerSecond;
  } catch {
    run.state = 'stopped';
    run.checks = run.checks.map(unfinished);
  } finally {
    clearInterval(keepAlive);
    if (current === ctrl) current = null;
    await store(run);
  }
}

/** Test a newly chosen default model. Local only: hosted providers bill every request. */
export function watchDefaultModel(busy: () => boolean): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    const c = changes.settings;
    if (area !== 'local' || !c?.newValue) return;
    const before = (c.oldValue as Partial<Settings> | undefined)?.defaultModel;
    const next = withDefaults(c.newValue as Partial<Settings>);
    // The very first pick isn't a change: the user is about to try it.
    if (!before || !next.defaultModel || before === next.defaultModel) return;
    stopModelTest();
    if (next.autoModelTest && isLocalUrl(next.provider.baseUrl) && !busy()) void testModel(next);
  });
}

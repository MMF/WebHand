import type { Check } from '../agent/modelTest';

/** Latest model test per model, kept in chrome.storage.local so any page can show it. */
export interface ModelTestRun {
  model: string;
  state: 'running' | 'done' | 'stopped';
  startedAt: number;
  checks: Check[];
  tokensPerSecond?: number;
}

export const MODEL_TESTS_KEY = 'modelTests';

export async function getModelTests(): Promise<Record<string, ModelTestRun>> {
  return ((await chrome.storage.local.get(MODEL_TESTS_KEY))[MODEL_TESTS_KEY] as Record<string, ModelTestRun> | undefined) ?? {};
}

export function onModelTests(cb: (tests: Record<string, ModelTestRun>) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[MODEL_TESTS_KEY]) cb((changes[MODEL_TESTS_KEY].newValue as Record<string, ModelTestRun> | undefined) ?? {});
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** "4 of 5 passed", counting only checks that apply to the model. */
export function testScore(t: ModelTestRun): { passed: number; total: number } {
  const counted = t.checks.filter((c) => c.status === 'pass' || c.status === 'fail');
  return { passed: counted.filter((c) => c.status === 'pass').length, total: counted.length };
}

/** Uploaded by someone other than the model's maker, or altered: tool calling is often worse. */
export function isCommunityModel(id: string): boolean {
  return /^(hf\.co|huggingface\.co)\//i.test(id) || /uncensored|abliterated/i.test(id);
}

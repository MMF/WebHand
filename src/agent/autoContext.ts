import { createProvider } from '../providers';
import { requestNumCtx } from './contextBudget';
import type { LoadedModel, ModelInfo, Provider } from '../providers/types';
import type { Settings } from '../shared/settings';

/** More than this rarely helps the agent, and costs memory and speed. */
export const AUTO_MAX = 65_536;
/** Used when the server doesn't say what the model supports, and the least Auto picks from a memory estimate. */
export const AUTO_MIN = 16_384;
/** Below this, long action tasks tend to run out of room. */
export const LOW_CONTEXT = 32_768;

/** Share of memory a model can use: macOS gives the GPU up to about 75%. */
const USABLE = 0.75;

export interface AutoInputs {
  modelMax?: number;
  sizeBytes?: number;
  kvBytesPerToken?: number;
  /** This computer's memory; undefined when the model runs elsewhere. */
  memoryBytes?: number;
  /** The window the model is loaded with now. */
  loaded?: number;
}

/** num_ctx for "Auto": the smallest of the model's maximum, 65,536 and what fits in memory. */
export function autoNumCtx(a: AutoInputs): number {
  if (!a.modelMax) return AUTO_MIN;
  const ceiling = Math.min(a.modelMax, AUTO_MAX);
  // Running with that much already: it fits, whatever the estimate says.
  if (a.loaded && a.loaded >= ceiling) return ceiling;
  if (!a.memoryBytes || !a.sizeBytes || !a.kvBytesPerToken) return ceiling;
  const fits = Math.floor((a.memoryBytes * USABLE - a.sizeBytes) / a.kvBytesPerToken / 4096) * 4096;
  return Math.min(ceiling, Math.max(AUTO_MIN, fits));
}

const cache = new Map<string, { info: ModelInfo; at: number }>();

export async function modelInfo(provider: Provider, model: string): Promise<ModelInfo> {
  const key = `${provider.config.baseUrl}|${model}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.info;
  const info = await provider.describeModel(model, AbortSignal.timeout(10_000)).catch((): ModelInfo => ({ id: model }));
  cache.set(key, { info, at: Date.now() });
  return info;
}

async function memoryFor(provider: Provider): Promise<number | undefined> {
  const { hostname } = new URL(provider.config.baseUrl);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return undefined;
  return (await chrome.system.memory.getInfo()).capacity;
}

export interface ModelContext {
  info: ModelInfo;
  /** The num_ctx to ask for. */
  numCtx: number;
  auto: boolean;
  /** The model as it is in memory now, if it is. */
  live?: LoadedModel;
}

/** The context window to use for a model. Every request goes through this, so Ollama never reloads between them. */
export async function resolveContext(provider: Provider, model: string, settings: Pick<Settings, 'numCtx' | 'numCtxAuto'>): Promise<ModelContext> {
  const [info, live, memoryBytes] = await Promise.all([
    modelInfo(provider, model),
    provider.loaded?.(model, AbortSignal.timeout(3000)),
    memoryFor(provider).catch(() => undefined),
  ]);
  const numCtx = settings.numCtxAuto
    ? autoNumCtx({ modelMax: info.contextLength, sizeBytes: info.sizeBytes, kvBytesPerToken: info.kvBytesPerToken, memoryBytes, loaded: live?.contextLength })
    : requestNumCtx({ setting: settings.numCtx, modelMax: info.contextLength });
  return { info, numCtx, auto: settings.numCtxAuto, live };
}

export interface ModelStatus {
  numCtx: number;
  auto: boolean;
  runner?: string;
  /** Context loaded now; undefined = not in memory, or the server doesn't say. */
  loaded?: number;
}

export async function modelStatus(model: string, settings: Settings): Promise<ModelStatus> {
  const { info, numCtx, auto, live } = await resolveContext(createProvider(settings.provider), model, settings);
  return { numCtx, auto, runner: live?.runner ?? info.runner, loaded: live?.contextLength };
}

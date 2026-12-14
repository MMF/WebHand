import type { Capability, ModelThinking } from './types';

/** Just the parts of ModelInfo that thinking depends on. */
export type ThinkingModel = { id?: string; capabilities?: Capability[]; thinking?: ModelThinking };

/**
 * Ollama `think` values. Booleans for on/off models; string levels for models that
 * report them in /api/show `thinking.values` (e.g. qwen4: false, low … max).
 */
export const THINK_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ThinkLevel = (typeof THINK_LEVELS)[number];
export type ThinkValue = boolean | ThinkLevel;

export const THINK_LABELS: Record<string, string> = {
  false: 'Off',
  true: 'On',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'X-High',
  max: 'Max',
};

export const thinkLabel = (v: ThinkValue): string => THINK_LABELS[String(v)] ?? String(v);

export function isThinkValue(v: unknown): v is ThinkValue {
  return typeof v === 'boolean' || (typeof v === 'string' && (THINK_LEVELS as readonly string[]).includes(v));
}

/** Parse /api/show's `thinking` block. Unknown values are dropped, not guessed. */
export function parseThinking(raw: unknown): ModelThinking | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as { values?: unknown; default?: unknown };
  if (!Array.isArray(r.values)) return undefined;
  const values = r.values.filter(isThinkValue);
  if (!values.length) return undefined;
  return { values, default: isThinkValue(r.default) ? r.default : undefined };
}

const rank = (v: ThinkValue): number => (v === false ? 0 : v === true ? -1 : THINK_LEVELS.indexOf(v) + 1);

/**
 * The `think` value to send for this model, given the user's preference.
 * Returns undefined when the model can't think (then `think` must be omitted).
 *
 * Ollama silently accepts invalid levels (e.g. "bogus" behaves like "low"), so we must
 * validate here rather than rely on a server error.
 */
export function resolveThink(
  model: ThinkingModel | undefined,
  preferred: ThinkValue,
): ThinkValue | undefined {
  const thinking = model?.thinking;
  if (!thinking && !model?.capabilities?.includes('thinking')) return undefined;
  const values = thinking?.values ?? [false, true];
  if (values.includes(preferred)) return preferred;

  const levels = values.filter((v): v is ThinkLevel => typeof v === 'string');
  if (typeof preferred === 'string') {
    if (levels.length) {
      // Nearest supported level; on a tie take the cheaper one.
      return levels.reduce((best, v) =>
        Math.abs(rank(v) - rank(preferred)) < Math.abs(rank(best) - rank(preferred)) ? v : best,
      );
    }
    if (values.includes(true)) return true;
  }
  if (preferred === true && levels.length) return thinking?.default ?? levels[0];
  // `false` unsupported (model always thinks), or nothing matched: use the model default.
  return thinking?.default ?? values.find((v) => v !== false) ?? values[0];
}

/** Options for a selector: the model's values in order, or nothing if it can't think. */
export function thinkOptions(model: ThinkingModel | undefined): ThinkValue[] {
  if (model?.thinking) return [...model.thinking.values].sort((a, b) => rank(a) - rank(b));
  return model?.capabilities?.includes('thinking') ? [false, true] : [];
}

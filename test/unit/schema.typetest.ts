// Compile-time checks for schema inference and defineTool (run by `tsc --noEmit`).
import type { Infer } from '../../src/shared/schema';
import { defineTool } from '../../src/tools/types';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <T extends true>(_: T) => {};

const clickSchema = {
  type: 'object',
  properties: {
    ref: { type: 'integer' },
    button: { type: 'string', enum: ['left', 'right', 'middle'] },
    double: { type: 'boolean' },
    point: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] },
    keys: { type: 'array', items: { type: 'string' } },
  },
  required: ['ref'],
} as const;

type ClickArgs = Infer<typeof clickSchema>;
assert<
  Equal<
    ClickArgs,
    { ref: number; button?: 'left' | 'right' | 'middle'; double?: boolean; point?: { x: number; y: number }; keys?: string[] }
  >
>(true);

export const sample = defineTool({
  name: 'navigate',
  description: 'Go to a URL.',
  schema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  requiresApproval: false,
  async execute({ url }) {
    const s: string = url;
    return { ok: true, content: s };
  },
});

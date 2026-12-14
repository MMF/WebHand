import type { ToolSpec } from '../providers/types';
import getText from './getText';
import readPage from './readPage';
import screenshot from './screenshot';
import type { Tool } from './types';

/** Every tool, in the order they're described to the model. */
export const TOOLS: readonly Tool[] = [readPage, getText, screenshot];

export const toolByName = (name: string): Tool | undefined => TOOLS.find((t) => t.name === name);

export const toolSpecs = (tools: readonly Tool[] = TOOLS): ToolSpec[] =>
  tools.map((t) => ({ name: t.name, description: t.description, parameters: t.schema }));

/** Conversation types shared by the side panel and the worker. */
import type { ChatStats } from '../providers/types';
import type { ThinkValue } from '../providers/think';
import type { LPError } from './errors';

/** What was attached to a user message, as shown in its "page context" chip. */
export interface PageContextView {
  url: string;
  title: string;
  /** Characters of snapshot sent, and whether it was cut. */
  chars: number;
  elements: number;
  truncated: boolean;
  /** The exact snapshot text sent (for the expandable chip). */
  snapshot?: string;
  /** Thumbnail data URL when a screenshot was attached. */
  screenshot?: string;
  /** Why context couldn't be read (restricted page etc.). */
  error?: LPError;
}

export interface ToolCallView {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: 'running' | 'done' | 'error';
  summary?: string;
  /** Result text as the model saw it (shortened for display). */
  content?: string;
  error?: LPError;
  thumb?: string;
}

export type MessagePart =
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'tool'; tool: ToolCallView };

export interface UIMessage {
  id: string;
  role: 'user' | 'assistant';
  /** User text. (Assistant output lives in `parts`.) */
  content: string;
  parts?: MessagePart[];
  context?: PageContextView;
  model?: string;
  think?: ThinkValue;
  stats?: ChatStats;
  error?: LPError;
  pending?: boolean;
}

/** Conversation types shared by the side panel and the worker. */
import type { ChatStats } from '../providers/types';
import type { ThinkValue } from '../providers/think';
import type { LPError } from './errors';
import type { ApprovalReason } from '../tools/types';

/** Log entry (shown as a tool card, but not a tool): the model's reply was unusable and was asked for again. */
export const RETRY = 'model_retry';

/** An action waiting for the user's go-ahead. */
export interface ApprovalPrompt {
  id: string;
  reason: ApprovalReason;
  level: 'change' | 'sensitive';
  summary: string;
  site: string;
  /** "Allow for the rest of this task on <site>" is offered (never for sensitive actions). */
  allowTask: boolean;
  /** upload_file: the user picks the file in the panel; Approve sends it. */
  needsFile?: { hint: string };
  /** A page in this task tried to instruct the assistant. */
  injection?: boolean;
}

export type ApprovalDecision = 'approve' | 'approve-task' | 'deny';

/** A file the user picked in the panel, sent to the page by upload_file. */
export interface UploadedFile {
  name: string;
  type: string;
  /** Base64 bytes. */
  data: string;
  size: number;
}

/** ask_user: the agent is waiting for the user's answer. */
export interface UserQuestion {
  id: string;
  question: string;
  options?: string[];
}

/** update_plan: the model's visible checklist. */
export interface PlanStep {
  title: string;
  status: 'pending' | 'in_progress' | 'done';
}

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
  /** Dual-model mode: the vision model that described the screenshot, and its description. */
  described?: { model: string; text: string };
  /** Why context couldn't be read (restricted page etc.). */
  error?: LPError;
}

export interface ToolCallView {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /**
   * running → done | error. awaiting-approval → (approved: running) | denied.
   * stopped: Stop was pressed (note says whether the action had already run).
   * skipped: queued after a Stop, never ran.
   */
  status: 'running' | 'done' | 'error' | 'awaiting-approval' | 'awaiting-user' | 'denied' | 'stopped' | 'skipped';
  approval?: ApprovalPrompt;
  question?: UserQuestion;
  /** The user's answer to ask_user. */
  answer?: string;
  /** update_plan checklist. */
  plan?: PlanStep[];
  /** done: the task's final summary and result. */
  final?: { summary: string; result?: string };
  /** Extra line for the card, e.g. "covered by your approval of Delete". */
  note?: string;
  summary?: string;
  /** Result text as the model saw it (shortened for display). */
  content?: string;
  error?: LPError;
  thumb?: string;
  /** A file for the user (record_gif's GIF). */
  file?: { name: string; dataUrl: string };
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
  /** User message sent through a "/" shortcut: its name (content holds the expanded prompt). */
  shortcut?: string;
  /** Tabs this task left open, and what the user chose to do with them. */
  openedTabs?: { open: { title: string; url: string }[]; closed?: number; kept?: boolean };
  /** Page text that tried to instruct the assistant. Shown only: never sent back to the model. */
  injection?: { site: string; text: string };
  /** Page Q&A mode (no actions) for this message. */
  mode?: 'act' | 'ask';
}

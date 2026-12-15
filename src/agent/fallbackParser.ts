import type { ChatMessage } from '../providers/types';

/**
 * Tool calls for models without native tool calling: the model writes
 *   ```json
 *   {"tool": "click", "args": {"ref": 12}}
 *   ```
 * The parser is tolerant of what small models actually produce: other key names
 * (name/arguments, function), <tool_call> tags, bare objects, arrays, trailing commas,
 * single quotes, comments and smart quotes.
 */
export interface ParsedCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface ParseResult {
  calls: ParsedCall[];
  /** The text looked like a tool call attempt (so a parse failure deserves a retry). */
  attempted: boolean;
  error?: string;
  /** The reply with tool-call blocks removed (what the user should see). */
  text: string;
}

const BLOCKS = [/```(?:json|tool|tool_call|javascript|js)?\s*\n?([\s\S]*?)```/gi, /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi];

export function repairJson(src: string): string {
  return src
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    // `// comment` to end of line, but not the // inside "https://…" (no quote after it).
    .replace(/(^|\s)\/\/[^\n"]*$/gm, '$1')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/,\s*([}\]])/g, '$1')
    .replace(/([{,]\s*)([A-Za-z_][\w-]*)\s*:/g, '$1"$2":') // unquoted keys
    .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, (_, s: string) => JSON.stringify(s.replace(/\\'/g, "'")))
    .trim();
}

function tryParse(src: string): unknown {
  try {
    return JSON.parse(src);
  } catch {
    return JSON.parse(repairJson(src));
  }
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toCall(v: unknown): ParsedCall | null {
  if (!isObj(v)) return null;
  const fn = isObj(v.function) ? v.function : v;
  const name = fn.tool ?? fn.name ?? fn.tool_name ?? fn.action;
  if (typeof name !== 'string' || !name) return null;
  let args: unknown = fn.args ?? fn.arguments ?? fn.parameters ?? fn.input ?? fn.params;
  if (typeof args === 'string') {
    try {
      args = tryParse(args);
    } catch {
      args = {};
    }
  }
  if (args === undefined) {
    // {"tool": "click", "ref": 12}: arguments inline.
    const { tool: _t, name: _n, tool_name: _tn, action: _a, function: _f, ...rest } = fn;
    args = rest;
  }
  return { name, arguments: isObj(args) ? args : {} };
}

/** Find balanced {...} / [...] spans in free text (for bare JSON without fences). */
function bareJson(text: string): { start: number; end: number; src: string }[] {
  const out: { start: number; end: number; src: string }[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{' && text[i] !== '[') continue;
    if (!/^[{[]\s*["'{]?\s*(tool|name|function|action)/.test(text.slice(i, i + 40).replace(/\s+/g, ' '))) continue;
    let depth = 0;
    let inStr: string | null = null;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inStr) {
        if (c === '\\') j++;
        else if (c === inStr) inStr = null;
      } else if (c === '"' || c === "'") inStr = c;
      else if (c === '{' || c === '[') depth++;
      else if (c === '}' || c === ']') {
        depth--;
        if (depth === 0) {
          out.push({ start: i, end: j + 1, src: text.slice(i, j + 1) });
          i = j;
          break;
        }
      }
    }
  }
  return out;
}

export function parseToolCalls(text: string, knownTools: readonly string[]): ParseResult {
  const calls: ParsedCall[] = [];
  const errors: string[] = [];
  let visible = text;
  let attempted = /"(tool|name)"\s*:|<tool_call>|```json/i.test(text);

  const spans: { src: string; whole: string }[] = [];
  for (const re of BLOCKS) {
    for (const m of text.matchAll(re)) spans.push({ src: m[1] ?? '', whole: m[0] });
  }
  if (!spans.length) for (const b of bareJson(text)) spans.push({ src: b.src, whole: b.src });

  for (const { src, whole } of spans) {
    if (!/tool|name|function|action/.test(src)) continue;
    attempted = true;
    try {
      const parsed = tryParse(src);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        const call = toCall(item);
        if (!call) {
          errors.push('Missing "tool" name.');
          continue;
        }
        if (!knownTools.includes(call.name)) {
          errors.push(`Unknown tool "${call.name}". Available: ${knownTools.join(', ')}.`);
          continue;
        }
        calls.push(call);
      }
      visible = visible.replace(whole, '');
    } catch (e) {
      errors.push(`Invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return {
    calls,
    attempted,
    error: calls.length ? undefined : errors[0] ?? (attempted ? 'No tool call found.' : undefined),
    text: visible.replace(/\n{3,}/g, '\n\n').trim(),
  };
}

/**
 * A conversation with native tool calls, as the same conversation in JSON mode, for a
 * request that offers no native tools.
 */
export function toTextCalls(messages: readonly ChatMessage[]): ChatMessage[] {
  return messages.map((m): ChatMessage => {
    if (m.role === 'assistant' && m.toolCalls?.length) {
      const blocks = m.toolCalls.map((c) => `\`\`\`json\n${JSON.stringify({ tool: c.name, args: c.arguments })}\n\`\`\``);
      return { role: 'assistant', content: [m.content, ...blocks].filter(Boolean).join('\n') };
    }
    if (m.role === 'tool') return { role: 'user', content: `Result of ${m.toolName ?? 'the tool'}:\n${m.content}`, ...(m.images ? { images: m.images } : {}) };
    return m;
  });
}

/** Instructions appended to the system prompt in fallback mode. */
export function fallbackInstructions(tools: readonly { name: string; description: string; schema: unknown }[]): string {
  const lines = tools.map((t) => `- ${t.name}: ${t.description}\n  args schema: ${JSON.stringify(t.schema)}`);
  return `## How to call tools
Call a tool by replying with ONE fenced JSON block and nothing after it:
\`\`\`json
{"tool": "click", "args": {"ref": 12}}
\`\`\`
After each call you get the result, then decide the next step. When the task is done, reply normally without a JSON block.

Available tools:
${lines.join('\n')}`;
}

import { describe, expect, it } from 'vitest';
import { readLines, readNdjson, readSse } from '../../src/providers/streams';
import { collect, streamOf } from './helpers';

describe('readLines', () => {
  it('joins lines split across chunks and handles CRLF and a trailing partial line', async () => {
    const lines = await collect(readLines(streamOf('ab', 'c\r\nde', 'f\n', 'tail')));
    expect(lines).toEqual(['abc', 'def', 'tail']);
  });

  it('decodes multi-byte UTF-8 split across chunks', async () => {
    const bytes = new TextEncoder().encode('héllo 👋\n');
    const lines = await collect(readLines(streamOf(bytes.slice(0, 2), bytes.slice(2, 8), bytes.slice(8))));
    expect(lines).toEqual(['héllo 👋']);
  });

  it('throws AbortError when the signal is aborted', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(collect(readLines(streamOf('a\n'), ctrl.signal))).rejects.toThrow(/Abort/);
  });
});

describe('readNdjson', () => {
  it('parses one object per line and skips blanks', async () => {
    const out = await collect(readNdjson(streamOf('{"a":1}\n\n{"b"', ':2}\n')));
    expect(out).toEqual([{ a: 1 }, { b: 2 }]);
  });
});

describe('readSse', () => {
  it('yields data payloads, ignores comments, stops at [DONE]', async () => {
    const out = await collect(
      readSse(streamOf(': ping\n\ndata: {"x":1}\n\ndata: {"x"', ':2}\n\ndata: [DONE]\n\ndata: {"late":true}\n\n')),
    );
    expect(out).toEqual(['{"x":1}', '{"x":2}']);
  });

  it('joins multi-line data fields', async () => {
    expect(await collect(readSse(streamOf('data: a\ndata: b\n\n')))).toEqual(['a\nb']);
  });
});

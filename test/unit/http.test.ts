import { describe, expect, it } from 'vitest';
import { errorText, httpError, networkError } from '../../src/providers/http';
import type { ProviderConfig } from '../../src/shared/settings';

const ollama: ProviderConfig = { type: 'ollama', baseUrl: 'http://localhost:11434', apiKey: '' };
const openai: ProviderConfig = { type: 'openai', baseUrl: 'http://localhost:1234/v1', apiKey: '' };

describe('error mapping', () => {
  it('maps Ollama 403 to CORS_BLOCKED with the setup link', () => {
    const e = httpError(ollama, 403, '');
    expect(e.code).toBe('CORS_BLOCKED');
    expect(e.help).toBe('setup-cors');
  });

  it('maps OpenAI-compatible 401 to AUTH_FAILED', () => {
    expect(httpError(openai, 401, '{"error":{"message":"bad key"}}').code).toBe('AUTH_FAILED');
  });

  it('detects missing tool support', () => {
    const e = httpError(ollama, 400, '{"error":"registry.ollama.ai/library/gemma:2b does not support tools"}');
    expect(e.code).toBe('NO_TOOL_SUPPORT');
  });

  it('detects a missing model', () => {
    expect(httpError(ollama, 404, '{"error":"model \\"nope\\" not found, try pulling it first"}').code).toBe(
      'MODEL_NOT_FOUND',
    );
  });

  it('falls back to HTTP_ERROR with the server message as detail', () => {
    const e = httpError(ollama, 500, '{"error":"out of memory"}');
    expect(e).toMatchObject({ code: 'HTTP_ERROR', detail: 'HTTP 500: out of memory' });
  });

  it('maps network failures to PROVIDER_UNREACHABLE', () => {
    const e = networkError(ollama, new TypeError('Failed to fetch'));
    expect(e).toMatchObject({ code: 'PROVIDER_UNREACHABLE', help: 'setup-ollama' });
    expect(e.message).toContain('ollama serve');
  });

  it('extracts messages from both error body shapes', () => {
    expect(errorText('{"error":"x"}')).toBe('x');
    expect(errorText('{"error":{"message":"y"}}')).toBe('y');
    expect(errorText('plain')).toBe('plain');
  });
});

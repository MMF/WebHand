import { WebHandError, type LPError } from '../shared/errors';
import type { ProviderConfig } from '../shared/settings';
import { isLocalUrl, presetFor } from './presets';

/** "Ollama", "OpenAI API", or "the model server" for custom servers. */
export function providerName(config: ProviderConfig): string {
  const p = presetFor(config);
  return p.id === 'custom' ? 'the model server' : p.label.replace(/ \(local\)$/, '');
}

/**
 * fetch() wrapper that turns network and HTTP failures into actionable WebHandErrors.
 * Exported pieces are pure so they can be unit tested.
 */
export async function request(
  config: ProviderConfig,
  url: string,
  init: RequestInit & { signal?: AbortSignal | undefined },
): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if (init.signal?.aborted) throw new WebHandError({ code: 'ABORTED', message: 'Stopped.' });
    throw new WebHandError(networkError(config, err));
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new WebHandError(httpError(config, res.status, body));
  }
  return res;
}

export function networkError(config: ProviderConfig, err: unknown): LPError {
  const name = providerName(config);
  return {
    code: 'PROVIDER_UNREACHABLE',
    message:
      config.type === 'ollama'
        ? `Can't reach Ollama at ${config.baseUrl}. Is it running? Start it with "ollama serve" or open the Ollama app.`
        : isLocalUrl(config.baseUrl)
          ? `Can't reach ${name} at ${config.baseUrl}. Check that the server is running and the base URL is right.`
          : `Can't reach ${name} at ${config.baseUrl}. Check your internet connection and the base URL.`,
    detail: err instanceof Error ? err.message : String(err),
    help: config.type === 'ollama' ? 'setup-ollama' : 'provider',
  };
}

/** Pull the human-readable message out of an Ollama / OpenAI error body. */
export function errorText(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: string | { message?: string } };
    if (typeof parsed.error === 'string') return parsed.error;
    if (parsed.error && typeof parsed.error.message === 'string') return parsed.error.message;
  } catch {
    /* not JSON */
  }
  return body.slice(0, 500);
}

export function httpError(config: ProviderConfig, status: number, body: string): LPError {
  const text = errorText(body);
  const detail = `HTTP ${status}${text ? `: ${text}` : ''}`;

  if (config.type === 'ollama' && status === 403) {
    return {
      code: 'CORS_BLOCKED',
      message:
        'Ollama refused the request from the extension (403). Allow extension origins by setting OLLAMA_ORIGINS=chrome-extension://* and restarting Ollama.',
      detail,
      help: 'setup-cors',
    };
  }
  if (config.type !== 'ollama' && (status === 401 || status === 403)) {
    return {
      code: 'AUTH_FAILED',
      message: `${providerName(config)} rejected the request. Check the API key in the settings page.`,
      detail,
      help: 'provider',
    };
  }
  if (/does not support tools/i.test(text)) {
    return {
      code: 'NO_TOOL_SUPPORT',
      message: 'This model does not support native tool calling.',
      detail,
    };
  }
  if (status === 404 && /model/i.test(text)) {
    return {
      code: 'MODEL_NOT_FOUND',
      message: `Model not found. ${config.type === 'ollama' ? 'Pull it with "ollama pull <model>" or pick another one.' : 'Pick another model.'}`,
      detail,
    };
  }
  if (status === 429) {
    return { code: 'HTTP_ERROR', message: `${providerName(config)} is rate-limiting requests (HTTP 429), or the account is out of credit.`, detail };
  }
  return { code: status === 500 && isBadOutput(text) ? 'BAD_TOOL_CALL' : 'HTTP_ERROR', message: `${providerName(config)} returned an error (HTTP ${status})${text ? `: ${text.slice(0, 200)}` : '.'}`, detail };
}

/**
 * The server could not parse what the model wrote, typically a tool call cut off midway
 * ("invalid tool call arguments … unexpected end of JSON input"). Asking again usually works.
 */
export function isBadOutput(text: string): boolean {
  return /tool[ _-]?call|\bjson\b/i.test(text);
}

export function badToolCall(name: string, args: string): WebHandError {
  return new WebHandError({ code: 'BAD_TOOL_CALL', message: `The model's "${name}" call was cut off or is not valid JSON.`, detail: `arguments: ${args.slice(-200)}` });
}

export function badResponse(what: string): WebHandError {
  return new WebHandError({ code: 'BAD_RESPONSE', message: `Unexpected response from the model server: ${what}` });
}

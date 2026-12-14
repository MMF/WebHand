import { LocalPilotError, type LPError } from '../shared/errors';
import type { ProviderConfig } from '../shared/settings';

const NAMES = { ollama: 'Ollama', openai: 'the model server' } as const;

/**
 * fetch() wrapper that turns network and HTTP failures into actionable LocalPilotErrors.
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
    if (init.signal?.aborted) throw new LocalPilotError({ code: 'ABORTED', message: 'Stopped.' });
    throw new LocalPilotError(networkError(config, err));
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new LocalPilotError(httpError(config, res.status, body));
  }
  return res;
}

export function networkError(config: ProviderConfig, err: unknown): LPError {
  const name = NAMES[config.type];
  return {
    code: 'PROVIDER_UNREACHABLE',
    message:
      config.type === 'ollama'
        ? `Can't reach Ollama at ${config.baseUrl}. Is it running? Start it with "ollama serve" or open the Ollama app.`
        : `Can't reach ${name} at ${config.baseUrl}. Check that the server is running and the base URL is right.`,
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
  if (config.type === 'openai' && (status === 401 || status === 403)) {
    return {
      code: 'AUTH_FAILED',
      message: 'The model server rejected the request. Check the API key in the options page.',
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
  return { code: 'HTTP_ERROR', message: `The model server returned an error (HTTP ${status}).`, detail };
}

export function badResponse(what: string): LocalPilotError {
  return new LocalPilotError({ code: 'BAD_RESPONSE', message: `Unexpected response from the model server: ${what}` });
}

import { LocalPilotError } from '../shared/errors';
import type { OffscreenRequest, OffscreenResponse } from '../shared/offscreen';

const URL_PATH = 'src/offscreen/index.html';
let creating: Promise<void> | null = null;

async function ensure(): Promise<void> {
  const url = chrome.runtime.getURL(URL_PATH);
  const existing = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT], documentUrls: [url] });
  if (existing.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: URL_PATH,
      reasons: [chrome.offscreen.Reason.CLIPBOARD, chrome.offscreen.Reason.WORKERS],
      justification: 'Copy text to the clipboard and read PDFs for the agent.',
    })
    .finally(() => (creating = null));
  await creating;
}

/** Run a job in the offscreen document. */
type Job = OffscreenRequest extends infer R ? (R extends OffscreenRequest ? Omit<R, 'target'> : never) : never;

export async function offscreen<T>(req: Job): Promise<T> {
  await ensure();
  const res = (await chrome.runtime.sendMessage({ ...req, target: 'offscreen' })) as OffscreenResponse | undefined;
  if (!res) throw new LocalPilotError({ code: 'UNKNOWN', message: 'The offscreen helper did not answer.' });
  if (!res.ok) throw new LocalPilotError({ code: 'UNKNOWN', message: res.error });
  return res.value as T;
}

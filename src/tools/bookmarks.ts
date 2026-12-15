import { wrapUntrusted } from '../shared/untrusted';
import { defineTool } from './types';

export default defineTool({
  name: 'bookmarks',
  description: "Search the user's bookmarks by words in the title or URL. Returns title, URL and folder.",
  schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  requiresApproval: false,
  async execute({ query }) {
    if (!(await chrome.permissions.contains({ permissions: ['bookmarks'] }))) return { ok: false, error: { code: 'UNKNOWN', message: 'Bookmark search is turned off. The user can turn on "History and bookmarks" in WebHand settings.' } };
    const found = (await chrome.bookmarks.search(query)).filter((b) => b.url).slice(0, 25);
    if (!found.length) return { ok: true, content: `No bookmarks match "${query}".`, summary: 'No matching bookmarks.' };
    const folderName = async (id?: string) => (id ? ((await chrome.bookmarks.get(id).catch(() => []))[0]?.title ?? '') : '');
    const lines = await Promise.all(found.map(async (b) => `- "${b.title}" ${b.url} · folder: ${(await folderName(b.parentId)) || '(root)'}`));
    return {
      ok: true,
      content: `Bookmarks matching "${query}":\n${wrapUntrusted(lines.join('\n'), { url: 'chrome://bookmarks', title: 'Bookmarks' })}`,
      summary: `${found.length} bookmark${found.length === 1 ? '' : 's'}.`,
    };
  },
});

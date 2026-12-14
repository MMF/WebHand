/**
 * The window whose active tab the panel works with: its own window, unless the panel was
 * opened with ?window=<id> (used by the E2E tests, which can't open the real side panel).
 */
export async function targetWindowId(): Promise<number | undefined> {
  const param = new URLSearchParams(location.search).get('window');
  if (param && /^\d+$/.test(param)) return Number(param);
  return (await chrome.windows.getCurrent()).id;
}

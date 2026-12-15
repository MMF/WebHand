import { sendToTab } from './page';

/** Badge + border glow while the agent controls a tab. */
export async function markAgentTab(tabId: number, on: boolean): Promise<void> {
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#4f46e5' }).catch(() => {});
  await chrome.action.setBadgeText({ tabId, text: on ? 'ON' : '' }).catch(() => {});
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.id !== undefined) await sendToTab(tab as chrome.tabs.Tab & { id: number }, { type: 'page/glow', on }).catch(() => {});
}

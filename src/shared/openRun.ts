/** Notification click → side panel: open this conversation from History (session storage). */
export const OPEN_RUN_KEY = 'panel/openRun';

export interface OpenRunRequest {
  conversationId: string;
  windowId: number;
  at: number;
}

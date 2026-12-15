import { useEffect, useState } from 'react';
import type { Settings } from '../../shared/settings';
import { Card, Rows, SwitchRow } from '../ui';

interface Props {
  draft: Settings;
  onChange: (patch: Partial<Settings>) => void;
  bridgeStatus: string | null;
}

/** Opt-in power features: history search, run_js and the MCP bridge. */
export function DeveloperSection({ draft, onChange, bridgeStatus }: Props) {
  return (
    <Card>
      <Rows>
        <HistoryToggle />
        <SwitchRow
          label="Allow the run_js tool"
          hint={
            <>
              Lets the agent run JavaScript in pages. On sites set to “Ask before acting”, each run asks you first and shows the code. On “Act without asking” sites it <b>runs directly</b>, and a script can do anything on the page, also what would otherwise ask, such as deleting or sending. Only turn it on for debugging or pages
              where the other tools can't reach.
            </>
          }
          checked={draft.allowRunJs}
          onChange={(allowRunJs) => onChange({ allowRunJs })}
        />
        <SwitchRow
          label="MCP bridge"
          hint={
            <>
              Lets MCP clients (e.g. Claude Code) use WebHand's browser tools. Needs the native host: run <code>npm run mcp:install</code> in the WebHand folder
              once, then add the MCP server it prints to your client. Site permissions apply, and anything that needs approval shows a Chrome notification with
              Approve / Deny.
              {draft.mcpBridge && bridgeStatus && (
                <span className="mt-1 block text-zinc-700 dark:text-zinc-300" data-testid="bridge-status">
                  Bridge: {bridgeStatus}
                </span>
              )}
            </>
          }
          checked={draft.mcpBridge}
          onChange={(on) => {
            if (!on) return onChange({ mcpBridge: false });
            // Native messaging is optional: Chrome asks the user the first time.
            void chrome.permissions.request({ permissions: ['nativeMessaging'] }).then((ok) => ok && onChange({ mcpBridge: true }));
          }}
        />
      </Rows>
    </Card>
  );
}

const HISTORY_PERMS: chrome.permissions.Permissions = { permissions: ['history', 'bookmarks'] };

/** search_history and bookmarks: optional permissions, granted (or revoked) here. */
function HistoryToggle() {
  const [granted, setGranted] = useState(false);
  useEffect(() => {
    void chrome.permissions.contains(HISTORY_PERMS).then(setGranted);
  }, []);
  return (
    <SwitchRow
      label="Let the agent search my history and bookmarks"
      hint={'Enables the search_history and bookmarks tools (e.g. "open the article I read yesterday"). Chrome asks for permission. Takes effect at once; no Save needed.'}
      checked={granted}
      onChange={(on) => {
        const req = on ? chrome.permissions.request(HISTORY_PERMS) : chrome.permissions.remove(HISTORY_PERMS).then((r) => !r);
        void req.then((ok) => setGranted(on ? ok : !ok));
      }}
    />
  );
}

import type { Settings } from '../../shared/settings';

interface Props {
  draft: Settings;
  onChange: (patch: Partial<Settings>) => void;
  bridgeStatus: string | null;
}

/** Opt-in power features: run_js and the MCP bridge. */
export function DeveloperSection({ draft, onChange, bridgeStatus }: Props) {
  return (
    <div className="space-y-4">
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={draft.allowRunJs} onChange={(e) => onChange({ allowRunJs: e.target.checked })} />
        <span>
          <span className="font-medium">Allow the run_js tool</span>
          <span className="block text-xs text-zinc-500">
            Lets the agent run JavaScript in pages. Off by default. Even when on, <b>every run asks you first</b> and shows the code. Only turn it on
            for debugging or pages where the other tools can't reach.
          </span>
        </span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={draft.mcpBridge} onChange={(e) => onChange({ mcpBridge: e.target.checked })} />
        <span>
          <span className="font-medium">MCP bridge: let MCP clients (e.g. Claude Code) use LocalPilot's browser tools</span>
          <span className="block text-xs text-zinc-500">
            Needs the native host: run <code>npm run mcp:install</code> in the LocalPilot folder once, then add the MCP server it prints to your client.
            Site permissions apply, and anything that needs approval shows a Chrome notification with Approve / Deny.
          </span>
          {draft.mcpBridge && bridgeStatus && (
            <span className="mt-1 block text-xs" data-testid="bridge-status">
              Bridge: {bridgeStatus}
            </span>
          )}
        </span>
      </label>
    </div>
  );
}

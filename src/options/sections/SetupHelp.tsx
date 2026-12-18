import { useState } from 'react';
import { id as pinnedId } from '../../../extension-key.json';
import { EXTENSION_ID, EXTENSION_ORIGIN } from '../../shared/extensionId';

const REPO = 'https://github.com/MMF/WebHand';
const RAW = 'https://raw.githubusercontent.com/MMF/WebHand/main';
const SCRIPT = 'scripts/setup-ollama-macos.sh';

function Cmd({ children }: { children: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="group relative">
      <pre className="overflow-x-auto rounded-lg bg-zinc-900 p-3 pr-14 font-mono text-[12px] leading-relaxed text-zinc-100">
        {children}
      </pre>
      <button
        type="button"
        className="absolute top-1.5 right-1.5 rounded bg-zinc-700 px-1.5 py-0.5 text-[11px] text-zinc-100 hover:bg-zinc-600"
        onClick={() => {
          void navigator.clipboard.writeText(children);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

const OS = ['macOS', 'Windows', 'Linux'] as const;
type Os = (typeof OS)[number];

function detectOs(): Os {
  const p = navigator.userAgent;
  if (/Win/i.test(p)) return 'Windows';
  if (/Linux|X11/i.test(p) && !/Android/i.test(p)) return 'Linux';
  return 'macOS';
}

export function SetupHelp({ highlight }: { highlight: string }) {
  const [os, setOs] = useState<Os>(detectOs);
  const [scope, setScope] = useState<'this' | 'any'>('this');
  const origin = scope === 'this' ? EXTENSION_ORIGIN : 'chrome-extension://*';
  const pinned = chrome.runtime.id === EXTENSION_ID;

  const ring = (id: string) => (highlight === id ? 'ring-2 ring-amber-400 ring-offset-2 dark:ring-offset-zinc-950' : '');

  return (
    <div className="space-y-6">
      <section id="setup-ollama" className={`rounded-lg ${ring('setup-ollama')}`}>
        <h3 className="font-semibold">1. Install and start Ollama</h3>
        <p className="mt-1 text-zinc-600 dark:text-zinc-400">
          Install from ollama.com, then pull a model that supports tool calling. Good starting points:{' '}
          <code className="font-mono">qwen3:8b</code> or <code className="font-mono">qwen2.5:7b</code> for the agent,{' '}
          <code className="font-mono">qwen2.5vl:7b</code> for vision.
        </p>
        <div className="mt-2">
          <Cmd>{'ollama pull qwen3:8b\nollama serve   # not needed if the Ollama app is running'}</Cmd>
        </div>
      </section>

      <section id="setup-cors" className={`rounded-lg ${ring('setup-cors')}`}>
        <h3 className="font-semibold">2. Allow the extension to talk to Ollama (CORS)</h3>
        <p className="mt-1 text-zinc-600 dark:text-zinc-400">
          Ollama only accepts requests from origins it trusts. If you see{' '}
          <span className="font-medium">“Ollama blocked the extension (CORS)”</span> or HTTP 403, set{' '}
          <code className="font-mono">OLLAMA_ORIGINS</code> and restart Ollama.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-md border border-zinc-300 p-0.5 dark:border-zinc-700">
            {OS.map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => setOs(o)}
                className={`rounded px-2.5 py-1 text-xs ${os === o ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900' : ''}`}
              >
                {o}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-xs">
            <input type="radio" checked={scope === 'this'} onChange={() => setScope('this')} />
            Only WebHand (recommended)
          </label>
          <label className="flex items-center gap-1.5 text-xs">
            <input type="radio" checked={scope === 'any'} onChange={() => setScope('any')} />
            Any extension
          </label>
        </div>

        <div className="mt-3 space-y-2">
          {os === 'macOS' && (
            <>
              <p className="text-xs text-zinc-500">Ollama app: set the variable, then quit Ollama from the menu bar and open it again.</p>
              <Cmd>{`launchctl setenv OLLAMA_ORIGINS "${origin}"`}</Cmd>
              <p className="text-xs text-zinc-500">
                Running <code className="font-mono">ollama serve</code> in a terminal instead:
              </p>
              <Cmd>{`OLLAMA_ORIGINS="${origin}" ollama serve`}</Cmd>
              <p className="text-xs text-zinc-500" data-testid="setup-script">
                <code className="font-mono">launchctl setenv</code> does not survive a reboot. To make it permanent,
                run{' '}
                <a href={`${REPO}/blob/main/${SCRIPT}`} target="_blank" rel="noreferrer" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                  setup-ollama-macos.sh
                </a>
                . It sets this for WebHand at every login. Add{' '}
                <code className="font-mono">--open-at-login</code> to also open Ollama then, or{' '}
                <code className="font-mono">--uninstall</code> to undo it.
              </p>
              <Cmd>{`curl -fsSLO ${RAW}/${SCRIPT}\nbash setup-ollama-macos.sh${EXTENSION_ID === pinnedId ? '' : ` --id ${EXTENSION_ID}`}`}</Cmd>
              <p className="text-xs text-zinc-500">Then remove Ollama from System Settings → General → Login Items, so it doesn’t start before the setting.</p>
            </>
          )}
          {os === 'Windows' && (
            <>
              <p className="text-xs text-zinc-500">
                In PowerShell or Command Prompt, then quit Ollama from the system tray and start it again:
              </p>
              <Cmd>{`setx OLLAMA_ORIGINS "${origin}"`}</Cmd>
            </>
          )}
          {os === 'Linux' && (
            <>
              <p className="text-xs text-zinc-500">systemd service (the default install):</p>
              <Cmd>{'sudo systemctl edit ollama.service'}</Cmd>
              <p className="text-xs text-zinc-500">Add these lines in the editor, save, then reload and restart:</p>
              <Cmd>{`[Service]\nEnvironment="OLLAMA_ORIGINS=${origin}"`}</Cmd>
              <Cmd>{'sudo systemctl daemon-reload && sudo systemctl restart ollama'}</Cmd>
            </>
          )}
        </div>
        <p className="mt-3 text-xs text-zinc-500">
          Then press <a href="#provider" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">Test connection</a>. WebHand’s extension ID is fixed:{' '}
          <code className="font-mono text-zinc-700 dark:text-zinc-300" data-testid="extension-id">{EXTENSION_ID}</code>. It stays the
          same wherever you load <code className="font-mono">dist/</code> from, so you only set this once.
        </p>
        {!pinned && (
          <p className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            This build is running as <code className="font-mono">{chrome.runtime.id}</code>, not the pinned ID. The manifest
            “key” may be missing; rebuild from the repo or use “Any extension”.
          </p>
        )}
      </section>

      <section>
        <h3 className="font-semibold">Using LM Studio, llama.cpp or vLLM instead</h3>
        <p className="mt-1 text-zinc-600 dark:text-zinc-400">
          Under <a href="#provider" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">Model server</a>, choose your server and set the base URL, e.g.{' '}
          <code className="font-mono">http://localhost:1234/v1</code> (LM Studio),{' '}
          <code className="font-mono">http://localhost:8080/v1</code> (llama.cpp server) or{' '}
          <code className="font-mono">http://localhost:8000/v1</code> (vLLM). For tool calling with llama.cpp, start
          the server with <code className="font-mono">--jinja</code>.
        </p>
      </section>
    </div>
  );
}

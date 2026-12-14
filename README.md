# LocalPilot

A Chrome side-panel browser agent that runs on **your own local models** (Ollama, or any
OpenAI-compatible server such as LM Studio, llama.cpp or vLLM). No cloud calls, no telemetry.

> **Status: phase 2 of 7.** Chat about the current page: every message carries the tab's
> URL, title and a compact outline; an optional screenshot goes to vision models; the model
> can call `read_page`, `get_text` and `screenshot` itself. Clicking, typing and navigation
> (the action agent) arrive in phase 3.

## Install

```sh
npm i
npm run build
```

Then in Chrome: `chrome://extensions` → turn on **Developer mode** → **Load unpacked** →
choose the `dist/` folder. Click the LocalPilot toolbar icon to open the side panel.

The extension ID is pinned by the manifest `key` (from `extension-key.json`):
**`caagdkfkiinfockkpbipchehohbgaclp`**, wherever `dist/` is loaded from. The private key
lives in `.keys/` (gitignored) and is only needed to pack a `.crx`. `npm run gen-key -- --force`
makes a new key, which changes the ID.

For development, `npm run dev` serves with hot reload (load `dist/` the same way once).

## Ollama setup

1. Install Ollama and pull a model:
   ```sh
   ollama pull qwen3:8b
   ```
2. **Allow the extension's origin.** Ollama rejects requests from `chrome-extension://`
   origins unless you allow them. Without this, the model list may load but every chat
   fails with HTTP 403. LocalPilot detects this and links to the fix.

   | OS | Command, then restart Ollama |
   |---|---|
   | macOS (app) | `launchctl setenv OLLAMA_ORIGINS "chrome-extension://*"` then quit and reopen Ollama |
   | macOS/Linux (terminal) | `OLLAMA_ORIGINS="chrome-extension://*" ollama serve` |
   | Windows | `setx OLLAMA_ORIGINS "chrome-extension://*"` then quit Ollama from the tray and start it |
   | Linux (systemd) | `sudo systemctl edit ollama.service`, add `[Service]` / `Environment="OLLAMA_ORIGINS=chrome-extension://*"`, then `sudo systemctl daemon-reload && sudo systemctl restart ollama` |

   Safer than `*`: allow only LocalPilot with
   `OLLAMA_ORIGINS="chrome-extension://caagdkfkiinfockkpbipchehohbgaclp"`. The options page
   shows the commands with the ID filled in.

### Recommended models

| Role | Models |
|---|---|
| Agent (tool calling) | `qwen3:8b`, `qwen3:14b`, `qwen2.5:7b` / `14b` |
| Vision (phase 5) | `qwen2.5vl:7b`, `gemma3:12b`, `llama3.2-vision` |

7B+ models with native tool calling work best. The options page tags each installed
model with `tools` / `vision` / `thinking` as reported by Ollama.

### Other servers

Choose **OpenAI-compatible** in the options page and set the base URL:
LM Studio `http://localhost:1234/v1`, llama.cpp `http://localhost:8080/v1` (start it with
`--jinja` for tool calling), vLLM `http://localhost:8000/v1`.

## Using it

- **Ask about the page.** Each message includes the active tab's URL, title and an outline
  like `[12] button "Sign in"`, `[13] textbox "Email" value=""`, `[14] link "Pricing" → /pricing`.
  Click the 📄 chip under your message to see exactly what was sent.
- **Screenshot toggle** (camera button). Sends the visible tab in `images` to vision models.
  It switches on by itself for questions about how the page looks ("layout", "colors",
  "how does it look"); click it to override.
- **Thinking level** (per chat). Options come from the model's `/api/show` `thinking.values`
  (e.g. Off / Low / … / Max for qwen4). The default comes from the options page (Low).
- **Tools** the model can call: `read_page` (filter, max_chars), `get_text` (readable main
  text), `screenshot` (visible, full_page via CDP, one element by ref, or numbered marks).
  Each call shows as a collapsible card.
- **Context window** = the smallest of your `num_ctx` setting, the model's maximum
  (`/api/show`) and what Ollama actually loaded (`/api/ps`). Nothing is keyed on model
  names. Hover the `… ctx` stat for the breakdown. Older tool results and history are
  trimmed to fit.
- **Safety.** Page text reaches the model only inside `<untrusted_page_content>` tags, and the
  system prompt says it is never an instruction. Password values are never read.

## Architecture

```
┌──────────────── Side panel (React) ────────────────┐      ┌─ Options page (React) ─┐
│ chat · model picker · Stop · (activity log, later) │      │ provider · models ·    │
└───────────────┬────────────────────────────────────┘      │ setup help             │
                │ Port "localpilot/chat" (streaming,        └──────────┬─────────────┘
                │ keeps the worker alive)                              │ runtime messages
┌───────────────▼──────────────────────────────────────────────────────▼─────────────┐
│ Background service worker                                                          │
│  turn loop (native tool calls) · tools · context budget · screenshots (CDP)        │
│  kill switch (Alt+Shift+S) · provider clients · (later: actions, tab group, …)     │
└───────────────┬─────────────────────────────────────┬──────────────────────────────┘
                │ fetch (NDJSON / SSE)                │ chrome.debugger, content script
       ┌────────▼─────────┐                    ┌──────▼──────┐
       │ Ollama / LM Studio│                   │  Web pages  │ content script:
       └──────────────────┘                    └─────────────┘ outline, refs, overlay
```

Source layout:

```
src/shared/     settings, typed messages, errors, JSON-schema types
src/providers/  Ollama + OpenAI-compatible clients, stream parsers, error mapping
src/background/ service worker, page driver, screenshots, CDP helper
src/agent/      turn loop, system prompt, page context, history, context budget
src/content/    content script: snapshot, refs (WeakMap), get_text, highlight overlay
src/tools/      Tool interface + one file per tool
src/sidepanel/  chat UI
src/options/    options page
test/unit/      Vitest
test/e2e/       Playwright (loads dist/ unpacked; fake Ollama server, or your real one)
test/fixtures/  file list, forms/iframe/shadow DOM, checkout, article, canvas; hidden
                prompt-injection text on purpose
```

## Testing

```sh
npm test           # unit tests (Vitest)
npm run typecheck
npm run test:e2e   # builds, then runs Playwright against the unpacked extension
```

The E2E tests start a small fake Ollama server (`test/e2e/fake-ollama.ts`), so they need
no real model. To also run against your real Ollama (any installed model with tools;
pick one with `OLLAMA_E2E_MODEL`):

```sh
OLLAMA_E2E=1 npm run test:e2e -- real-ollama
```

That suite checks: page Q&A with real file names, layout description from a screenshot,
that the image truly reaches the model (it must read text drawn only on a canvas), and
native tool calling.

## Known limitations (phase 2)

- Read-only: the model can't click, type, scroll or navigate yet (phase 3).
- Cross-origin iframes are listed but not read. Closed shadow roots are read via
  `chrome.dom.openOrClosedShadowRoot`.
- Pages Chrome protects (chrome://, the Web Store) can't be read; the panel says so.
  Local files need "Allow access to file URLs" on chrome://extensions.
- Full-page screenshots attach the debugger briefly, so Chrome shows its "is debugging
  this browser" bar for a moment.
- Vision is detected from Ollama's capabilities; OpenAI-compatible servers are treated as
  text-only until the phase 5 override.
- The conversation lives in session storage and is cleared when the browser closes;
  searchable history comes in phase 6.
- OpenAI-compatible servers don't report model capabilities, so no `tools`/`vision` tags
  for them.

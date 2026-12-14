# LocalPilot

A Chrome side-panel browser agent that runs on **your own local models** (Ollama, or any
OpenAI-compatible server such as LM Studio, llama.cpp or vLLM). No cloud calls, no telemetry.

> **Status: phase 1 of 7.** Side panel with streaming chat, model picker, options page,
> Ollama + OpenAI-compatible providers, and setup diagnostics. Page reading, the agent
> loop and browser actions arrive in phases 2–4.

## Install

```sh
npm i
npm run build
```

Then in Chrome: `chrome://extensions` → turn on **Developer mode** → **Load unpacked** →
choose the `dist/` folder. Click the LocalPilot toolbar icon to open the side panel.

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

   The options page shows these commands with your exact extension ID filled in (safer
   than `*`).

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

## Architecture

```
┌──────────────── Side panel (React) ────────────────┐      ┌─ Options page (React) ─┐
│ chat · model picker · Stop · (activity log, later) │      │ provider · models ·    │
└───────────────┬────────────────────────────────────┘      │ setup help             │
                │ Port "localpilot/chat" (streaming,        └──────────┬─────────────┘
                │ keeps the worker alive)                              │ runtime messages
┌───────────────▼──────────────────────────────────────────────────────▼─────────────┐
│ Background service worker                                                          │
│  chat sessions · kill switch (Alt+Shift+S) · provider clients                      │
│  (later: agent loop, tools, CDP, tab group, alarms, history)                       │
└───────────────┬─────────────────────────────────────┬──────────────────────────────┘
                │ fetch (NDJSON / SSE)                │ chrome.debugger, content script
       ┌────────▼─────────┐                    ┌──────▼──────┐
       │ Ollama / LM Studio│                   │  Web pages  │  (phase 2+)
       └──────────────────┘                    └─────────────┘
```

Source layout:

```
src/shared/     settings, typed messages, errors, JSON-schema types
src/providers/  Ollama + OpenAI-compatible clients, stream parsers, error mapping
src/background/ service worker
src/tools/      Tool interface (one file per tool from phase 2)
src/sidepanel/  chat UI
src/options/    options page
test/unit/      Vitest
test/e2e/       Playwright (loads dist/ unpacked; uses a fake Ollama server)
```

## Testing

```sh
npm test           # unit tests (Vitest)
npm run typecheck
npm run test:e2e   # builds, then runs Playwright against the unpacked extension
```

The E2E tests start a small fake Ollama server (`test/e2e/fake-ollama.ts`), so they need
no real model. It can also run on its own for manual testing.

## Known limitations (phase 1)

- Chat only: the model can't see or act on pages yet.
- The conversation lives in session storage and is cleared when the browser closes;
  searchable history comes in phase 6.
- OpenAI-compatible servers don't report model capabilities, so no `tools`/`vision` tags
  for them.

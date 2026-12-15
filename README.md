# LocalPilot

A Chrome side-panel browser agent that runs on **your own local models** (Ollama, or any
OpenAI-compatible server such as LM Studio, llama.cpp or vLLM). No cloud calls, no telemetry.

> **Status: all 7 phases built.** Chat about the page, or tell it what to do: it clicks,
> types, scrolls, drags, uploads and navigates with trusted input, waits for the page to
> settle, checks that each action changed something, and asks before anything risky. It
> also works across tabs, sees screenshots (or has a vision model describe them), runs saved
> shortcuts, recorded workflows and scheduled tasks, and can be driven by Claude Code or any
> other MCP client.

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
- **Vision.** Whether a model sees images comes from Ollama's capabilities. Each model has an
  **Accepts images: Auto / Yes / No** override in options; use Yes for OpenAI-compatible
  servers, which don't report capabilities. Images from `screenshot` and `zoom` are sent to
  OpenAI-style APIs as a user message right after the tool result, because those APIs don't
  take images in tool messages.
- **Dual-model mode.** Pick a **Vision model** in options. When the chat model can't see,
  the 📷 screenshot and the `screenshot` / `zoom` tools go to the vision model. It describes
  the image (positions as pixel coordinates, answering the agent's `question` first), and
  the chat model gets that text inside the untrusted-content tags. The 📄 chip shows
  "👁 model" and the description.
- **Thinking level**, remembered per model. Options come from the model's `/api/show`
  `thinking.values` (e.g. Off / Low / … / Max for qwen4); the default comes from the options
  page (Low). High and above show a hint on action tasks, because they make every step slow.
- **Models without native tool calling** still work: they get a JSON format to write
  (```` ```json {"tool": "click", "args": {"ref": 12}} ``` ````), parsed tolerantly (other key
  names, `<tool_call>` tags, trailing commas, single quotes, comments) with one retry on a
  broken call. The JSON is hidden from the chat.
- **Tell it what to do** ("open the Security folder", "fill in my name"). Every step shows
  in the activity log as a card: ✓ done, ✕ failed, ? waiting for you, ⊘ denied, ■ stopped,
  – not run.
- **Tools.** Reading: `read_page`, `get_text`, `find` (scrolls long and virtualized lists to
  reach items), `screenshot`, `zoom` (full-resolution crop of one element or region;
  cheaper than a screenshot), `look` (a visual question, answered by the model or the vision
  model), `extract_data` (JSON matching a schema you give, using the server's structured
  output and validated), `read_pdf` (text of the PDF in the tab or at a URL, by page range),
  `search_history` and `bookmarks` (your browser history and bookmarks). Also: `select_text`,
  `clipboard_write` (asks in Ask mode), and `notes` (a scratchpad that stays visible to the
  model even after old steps are trimmed). Acting: `click`, `type`, `key_press`, `form_input`, `scroll`,
  `hover`, `drag`, `upload_file`, `handle_dialog`, `navigate`, `reload`, `wait`. Tabs:
  `tabs_list`, `switch_tab`, `tabs_create`, `tabs_close`. Task:
  `ask_user` (question with buttons, for sign-ins, CAPTCHAs, 2FA and ambiguous choices),
  `update_plan` (checklist at the top of the reply), `done` (ends the task with a result
  card).
- **How an action runs:** read the page → act (CDP trusted mouse and keyboard; page events
  as a fallback if the debugger is refused, and the result says so) → wait until the page
  settles (load finished, network quiet 500 ms, DOM quiet 500 ms; SPAs included) → read it
  again → tell the model what changed. If nothing changed, it gets `NO VISIBLE CHANGE` and is
  told not to repeat itself. A third identical try after no change is blocked (loop detection).
- **New tabs.** If an action opens a tab (`window.open`, "Open in Word", target=_blank), the
  result says `This action opened a NEW TAB (tab_id N): "title" url`, it counts as a change,
  the tab joins a purple **LocalPilot** tab group, and the model can `switch_tab` to it.
- **No duplicate creations.** Results name new list items (`New items: "Document.docx"`) and
  toasts. After a create/send/upload/submit has had an effect, doing the same kind again in
  the same task is blocked until the model checks the first attempt or gives a `reason`.
- **`type` only types into text fields.** Aimed at a button, it fails with the editable
  fields nearby and a hint to click a rename-style title first.
- **Coordinates** (only when there is no ref) are pixels in the latest screenshot. They are
  mapped back through downscaling and device pixel ratio, hit-tested, and the result says
  what was there: `Clicked (100,271) → menuitem "Word document" [41]`.
- **Visible cursor.** A purple cursor glides to each target (about 300 ms) before a click,
  hover or drag, ripples on click and highlights the field being typed into. Off or
  slow/normal/fast in options. It disappears when the task ends.
- **Refs survive re-renders.** Each `[n]` remembers its role and name, so a virtualized row
  that was re-created keeps its ref. Refs are unique across navigations in a tab, so a ref
  from an old page can never hit an element on the new one.
- **JavaScript dialogs** (alert, confirm, prompt, "leave page?") are detected through CDP and
  reported to the model, which answers them with `handle_dialog`. A dialog never freezes the
  agent: every page request also times out after 20 s.
- **Site permissions** (chip at the top of the panel, one click to change; full list in
  options): *Ask before acting* (default for every new site), *Act without asking*, or
  *Blocked*. Reading and opening things never ask. Entering or changing data asks in *Ask*
  mode. **Approve covers that one action.** The wider scope is a separate button, "Allow
  similar actions on this site for this task" (same tool and kind, same site; ordinary
  changes only). **Always asked, in every mode:** delete, share, move, sending messages,
  purchases, payment-form submits, downloads, uploads. The target is highlighted on the page
  while you decide. Approving one also covers its own confirmation dialog if that is the very
  next action (e.g. "Delete 1 item?" → Delete), and the card says so. Deny, and the model is
  told not to retry or work around it.
- **Passwords are never typed.** The field is highlighted and the agent asks you to type it.
- **Act / Ask switch** (next to the thinking level). *Ask* is Page Q&A: the model reads and
  answers but gets no action tools at all.
- **"/" shortcuts.** Save prompts in options → Shortcuts. Type `/` in the panel for
  autocomplete. Text after the name is added (`/summarize in French`). The message shows
  the `/name` badge, and expands to the full prompt.
- **Workflow recording.** Press ⏺, do the task yourself, then press Stop recording. Clicks,
  typing, checkboxes, keys, submits, selections and navigations are captured as steps by
  role and name, each with a small screenshot. Only real user input is recorded, and a
  password is recorded as "ask the user", never its value. Review the steps and save them as
  a shortcut. Running it gives the agent the steps *as a guide*, so it adapts when the page
  has changed. Options → Recorded workflows shows the steps and screenshots.
- **Scheduled tasks** (options → Scheduled tasks): a prompt or `/shortcut`, once, hourly,
  daily or weekly, optionally on a start page (opened in a background tab and closed after).
  Runs use `chrome.alarms` and work unattended: anything that needs approval, or a question
  to you, is skipped and reported. The status reads "needs you", the chat is saved to
  history with ⏰, and a Chrome notification shows the result. "Run now" tests a schedule.
- **History** (clock button). Every chat is saved locally in IndexedDB. You can search
  across titles and answers, reopen and continue a chat, and export Markdown or JSON.
  Options → Your data exports or clears everything.
- **Right-click menu:** "Ask LocalPilot about this page / “selection” / this image" and
  "Summarize this page". The panel opens in Page Q&A mode. Images are attached to the
  question, or described by the vision model in dual-model mode.
- **📌 Pin a tab** (button by the tab name above the input). The agent stays on that tab even
  if you switch tabs; the footer shows its title.
- **The agent's tabs.** On its first action the agent's tab joins a purple **LocalPilot** tab
  group (or stays in your group, if it was already in one). Tabs it opens join it too. Tab
  tools only see and touch these tabs. Your other tabs are never listed, and the tab where
  the task started is never closed.
- **Stop** (side panel button, Alt+Shift+S, or **■ Stop** on the pill at the bottom of the
  page while it works) takes effect before the next step. Agent clicks can't hit the pill:
  it ignores input for a moment around every agent action. The log shows what ran,
  what was stopped mid-way, and what never ran.
- **Resume.** Tasks are saved after every step. If Chrome suspends the background worker
  mid-task, a banner offers Resume or Dismiss.
- While the agent controls a tab, the toolbar badge shows ON and the page gets a purple
  border glow (it moves with `switch_tab`).
- **Context window** = the smallest of your `num_ctx` setting, the model's maximum
  (`/api/show`) and what Ollama actually loaded (`/api/ps`). Nothing is keyed on model
  names. Hover the `… ctx` stat for the breakdown. Older tool results and history are
  trimmed to fit.
- **Safety.** Page text reaches the model only inside `<untrusted_page_content>` tags, and the
  system prompt says it is never an instruction. Password values are never read.

## Developer tools (phase 7)

- `read_console` lists console messages, uncaught exceptions and browser log entries (failed
  loads, for example). It filters by minimum level and a regex.
- `read_network` lists requests with method, status, type, size and time. It filters by URL
  regex, status (`404`, `5xx`) or failed only.
- Both buffers start when LocalPilot attaches its debugger to the tab: at the first action,
  or the first call to one of these tools. To catch what happens on load, ask it to reload.
- `extract_table` returns an HTML table or ARIA grid as CSV or JSON (header row as keys).
  Without a ref it takes the biggest table on the page.
- `download` saves a URL, or text the agent made (CSV, JSON…), to Downloads. It **always**
  asks first, even on sites set to "Act without asking".
- `run_js` is **off by default** (options → Developer tools). When on, **every run asks you
  first** and shows the code. Results come back as page data, inside untrusted tags.
- `resize_window` sets the viewport to `mobile` (390×844, touch), `tablet`, `desktop`, or any
  width×height. It is reset when the task ends.
- `record_gif` records actions as an animated GIF: `start`, the actions, then `stop`. Each
  action adds a frame before and after it, captioned with the step. The GIF appears in
  the panel with a download link.

### MCP bridge: Claude Code (or any MCP client) drives your browser

```
MCP client ⇄ stdio ⇄ mcp/server.mjs ⇄ private Unix socket (~/.localpilot/bridge.sock, 0600)
          ⇄ mcp/host.mjs (native messaging host, started by Chrome) ⇄ LocalPilot extension
```

1. `npm run mcp:install`. This registers the native host for Google Chrome, for this user
   only. Add `-- --browser chromium|edge|brave|chrome-beta` for other browsers, or
   `-- --dir <NativeMessagingHosts folder>` for any other place. `--uninstall` removes it.
2. Options → Developer tools → turn on **MCP bridge**. The status line should say
   "connected".
3. Add the server to your client. The installer prints the exact command, e.g.
   `claude mcp add localpilot -- node /path/to/LocalPilot/mcp/server.mjs`.

The client gets the same browser tools: reading, actions, tabs, developer tools, and
`run_js` only if you turned it on. It does not get the panel-only ones (ask_user, done,
update_plan, notes, record_gif).

- **Where it works.** Calls start in the active tab of the focused window. They work in a
  LocalPilot tab group with the glow and badge, and the tab is released after a quiet minute.
- **Safety.** Site permissions apply ("Blocked" refuses, "Ask before acting" asks). Sensitive
  actions show a Chrome notification with **Approve once / Deny**; closing it, or waiting 2
  minutes, denies.
- **Kill switch.** The Stop button and Alt+Shift+S stop bridge work too.
- **Local only.** The host and server are plain Node scripts with no dependencies, and
  nothing leaves this machine.
- **Windows.** Register the host in the registry (HKCU\Software\Google\Chrome\
  NativeMessagingHosts\com.localpilot.bridge, pointing at the JSON). The socket becomes a
  named pipe. This is untested.

## Architecture

```
┌──────────────── Side panel (React) ────────────────┐      ┌─ Options page (React) ─┐
│ chat · activity log · approvals · Stop · pin · site │      │ provider · models ·    │
└───────────────┬────────────────────────────────────┘      │ setup help             │
                │ Port "localpilot/chat" (streaming,        └──────────┬─────────────┘
                │ keeps the worker alive)                              │ runtime messages
┌───────────────▼──────────────────────────────────────────────────────▼─────────────┐
│ Background service worker                                                          │
│  agent loop (native tools or JSON fallback) · approvals · loop detection · resume   │
│  CDP session: trusted input, network idle, dialogs · tools · context budget        │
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
src/background/ service worker, page driver, action driver (settle + verify), CDP
                session, approvals, key combos
src/agent/      loop, prompt, risk classifier, verification diff, loop detector, JSON
                fallback parser, task store (resume), context budget
src/content/    content script: snapshot, refs (WeakMap + fingerprints), actions
                (hit-testing, scroll search, form input), overlay + glow
src/tools/      Tool interface + one file per tool
src/offscreen/  offscreen document: clipboard writes, pdf.js
mcp/            MCP stdio server, native messaging host, installer (plain Node)
src/sidepanel/  chat UI
src/options/    options page
test/unit/      Vitest
test/e2e/       Playwright (loads dist/ unpacked; fake Ollama server, or your real one)
test/fixtures/  file list, SharePoint-like SPA with a virtualized list, forms/iframe/
                shadow DOM, dialogs/upload/drag playground, checkout, article, canvas;
                hidden prompt-injection text on purpose
```

## Testing

```sh
npm test           # unit tests (Vitest)
npm run typecheck
npm run test:e2e   # builds, then runs Playwright against the unpacked extension
```

The E2E tests start a small fake Ollama server (`test/e2e/fake-ollama.ts`), so they need
no real model. Agent tests script it step by step (`ollama.script([...])`), with refs
resolved from the outline the extension really sent. To also run against your real Ollama (any installed model with tools;
pick one with `OLLAMA_E2E_MODEL`):

```sh
OLLAMA_E2E=1 npm run test:e2e -- real-ollama
```

That suite checks: page Q&A with real file names, layout description from a screenshot,
that the image truly reaches the model (it must read text drawn only on a canvas), native
tool calling, and the phase 3 benchmark: "open the Security folder" on the SharePoint-like
fixture (virtualized list, SPA navigation). It also covers the later phases: tabs, vision
override over /v1, extract_data, read_pdf, debugging with the console and network tools,
and extract_table → download.

## Known limitations

- While the debugger is attached (during a task), Chrome shows its "is debugging this
  browser" bar. If you close that bar or open DevTools on the tab, the agent falls back to
  page events (it says so in the result); hover and drag then need the debugger.
- Cross-origin iframes are listed but not read or clicked into. Closed shadow roots are read
  via `chrome.dom.openOrClosedShadowRoot`.
- Pages Chrome protects (chrome://, the Web Store) can't be read or controlled.
  Local files need "Allow access to file URLs" on chrome://extensions.
- Uploads are limited to 25 MB and to pages that take files through an `<input type=file>`
  or a drop zone.
- Approval coverage ("this approval also covers its confirmation dialog") is for the very next
  action only, on the same site, and only for targets inside a dialog.
- Console and network logs only cover the time since LocalPilot attached to the tab (up to
  500 messages and 400 requests). Response bodies aren't kept.
- `resize_window` emulates the viewport (like DevTools device mode). The real window keeps
  its size.
- MCP bridge approvals are notifications, not the side panel, so a turned-off notification
  permission for Chrome means every sensitive action is denied.
- In dual-model mode the vision model's description is only as good as that model. Small
  vision models misread dense UIs, so the agent still prefers refs from the outline.
- Scheduled tasks run only while Chrome is open (missed runs aren't replayed), and each can
  take up to 10 minutes. They use your default model and thinking level.
- Recording ignores events that pages fire from scripts. That's on purpose, but it means a
  few custom widgets that only react to synthetic events won't show up as steps.
- `read_pdf` reads text PDFs (pdf.js in an offscreen document); scanned PDFs have no text,
  so use `look` / `screenshot`.

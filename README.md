# WebHand

**A browser agent for Chrome that runs entirely on your own machine.**

WebHand lives in Chrome's side panel. Ask it about the page you're on, or tell it what to do
("open the Security folder", "fill in this form", "save this table as CSV"). It reads the
page, clicks, types, scrolls, switches tabs, and checks each step worked. It asks you before
anything risky.

It runs on **local models**: [Ollama](https://ollama.com), or any OpenAI-compatible server
(LM Studio, llama.cpp, vLLM). **No cloud calls and no telemetry.** Your pages, prompts and
history never leave your computer.

## How it works

Everything runs on your computer. WebHand sits between you, your local model and the page.

```mermaid
flowchart LR
  subgraph PC["🖥️ Your computer: nothing leaves it"]
    direction LR
    U(["🙂 You"])
    subgraph CH["Chrome"]
      direction TB
      P["💬 WebHand side panel<br/>chat · approvals · Stop"]
      W["🧠 WebHand agent<br/>(extension service worker)"]
      T["🌐 Web page<br/>in the purple WebHand tab group"]
      P <--> W
      W <-->|"reads the page outline<br/>clicks and types (trusted input)"| T
    end
    M[("🦙 Local model<br/>Ollama · LM Studio · llama.cpp · vLLM")]
    V[("👁️ Vision model<br/>(optional)")]
    C["🔌 MCP client<br/>Claude Code · VS Code · Cursor"]
    U -->|"“Open the Security folder”"| P
    W <-->|"prompt + tool list<br/>⇄ tool calls"| M
    W <-.->|"screenshots ⇄ descriptions"| V
    C <-.->|"MCP bridge (stdio + native messaging)"| W
  end
```

Each task is a loop. WebHand reads the page, the local model picks one tool, WebHand runs
it and reports what changed. Risky steps wait for you.

```mermaid
sequenceDiagram
  autonumber
  actor You
  participant WH as WebHand
  participant LM as Local model
  participant Page as Web page
  You->>WH: "Create a folder named Reports"
  loop until the model calls done
    WH->>Page: read the page outline
    Page-->>WH: [12] button "New", [13] row "Docs" ...
    WH->>LM: task + tools + outline (marked as untrusted data)
    LM-->>WH: tool call, e.g. click(ref 12)
    opt risky action, or site set to "Ask before acting"
      WH->>You: Approve? (target highlighted on the page)
      You-->>WH: Approve
    end
    WH->>Page: trusted click, then wait until the page settles
    Page-->>WH: what changed: new items, new tab, message
    WH->>LM: tool result (or NO VISIBLE CHANGE)
  end
  LM-->>WH: done("Created folder Reports")
  WH-->>You: result card
```

---

## Contents

- [How it works](#how-it-works)
- [Highlights](#highlights)
- [Quick start](#quick-start)
- [Model setup](#model-setup)
- [Using WebHand](#using-webhand)
- [Tools](#tools)
- [Safety model](#safety-model)
- [MCP bridge: drive the browser from Claude Code](#mcp-bridge-drive-the-browser-from-claude-code)
- [Development](#development)
- [Architecture](#architecture)
- [Known limitations](#known-limitations)

## Highlights

- **Local by design.** It talks only to the model server you configure (localhost by default).
- **Acts like a person.** It uses trusted mouse and keyboard input through the Chrome
  DevTools Protocol, so it works on React and Vue apps, virtualized lists and shadow DOM.
  It waits for the page to settle and verifies every action.
- **Safe by default.** It asks before acting on a new site. It always asks before deletes,
  sends, purchases, downloads and uploads. It never types passwords. Page content is
  treated as untrusted data, which guards against prompt injection.
- **Works with any model.** The context window is read from the server, never hard-coded.
  Models without native tool calling use a tolerant JSON fallback.
- **Vision when you have it.** It attaches screenshots for vision models. If your chat model
  can't see, a second "vision model" can describe images for it.
- **Automation.** It has "/" shortcuts, record-a-workflow-then-replay, scheduled tasks,
  searchable history and a right-click menu.
- **Developer tools.** It can read the console and network log, extract tables, download
  files, emulate devices, record GIFs, and run JavaScript (opt-in, with approval).
- **MCP bridge.** Claude Code or any MCP client can drive your browser through WebHand, with
  the same permissions and approvals.

## Quick start

Requirements: Node 20+, Chrome (or Chromium, Edge, Brave), and a local model server.

```sh
git clone https://github.com/MMF/WebHand.git
cd WebHand
npm install
npm run build
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `dist/` folder.
3. Click the WebHand toolbar icon to open the side panel. The options page opens on first
   run to pick your model.

The extension ID is pinned by the `key` in `extension-key.json`, so it is always
**`caagdkfkiinfockkpbipchehohbgaclp`**, wherever `dist/` is loaded from.

## Model setup

### Ollama

```sh
ollama pull qwen3:8b
```

Ollama rejects requests from browser extensions unless you allow their origin. If you skip
this step, the model list loads but chats fail with HTTP 403. WebHand detects this and
links you to the fix.

| OS | Command (then restart Ollama) |
|---|---|
| macOS (app) | `launchctl setenv OLLAMA_ORIGINS "chrome-extension://*"`, then quit and reopen Ollama |
| macOS / Linux (terminal) | `OLLAMA_ORIGINS="chrome-extension://*" ollama serve` |
| Windows | `setx OLLAMA_ORIGINS "chrome-extension://*"`, then restart Ollama from the tray |
| Linux (systemd) | `sudo systemctl edit ollama.service`, add `[Service]` and `Environment="OLLAMA_ORIGINS=chrome-extension://*"`, then `sudo systemctl daemon-reload && sudo systemctl restart ollama` |

To allow only WebHand instead of every extension, use
`OLLAMA_ORIGINS="chrome-extension://caagdkfkiinfockkpbipchehohbgaclp"`.

### Recommended models

| Role | Models |
|---|---|
| Agent (tool calling) | `qwen3:8b`, `qwen3:14b`, `qwen2.5:7b` / `14b` |
| Vision | `qwen2.5vl:7b`, `gemma3:12b`, `llama3.2-vision` |

Models of 7B or more with native tool calling work best. The options page tags each
installed model with `tools`, `vision` and `thinking`, as reported by Ollama.

### Other servers

Choose **OpenAI-compatible** in the options page and set the base URL:

| Server | Base URL |
|---|---|
| LM Studio | `http://localhost:1234/v1` |
| llama.cpp | `http://localhost:8080/v1` (start it with `--jinja` for tool calling) |
| vLLM | `http://localhost:8000/v1` |

These servers don't report capabilities. Set **Accepts images: Yes** on a vision model in
the options page.

### Context window

The context window is the **smallest** of three values:

- your `num_ctx` setting;
- the model's maximum, from `/api/show`;
- what Ollama actually loaded, from `/api/ps`.

Nothing is keyed on model names, so brand-new models work without code changes. Hover the
`… ctx` stat in the panel for the breakdown. Older tool results and history are trimmed to
fit.

## Using WebHand

### Ask or act

- **Ask (Page Q&A).** The model reads the page and answers. It gets no action tools at all.
- **Act.** The model can use every tool. Each step appears in the activity log as a card:
  ✓ done, ✕ failed, ? waiting for you, ⊘ denied, ■ stopped, – not run.

Every message includes the tab's URL, title and an outline of the page, such as
`[12] button "Sign in"` or `[13] textbox "Email" value=""`. Click the 📄 chip under your
message to see exactly what the model received.

### How an action runs

1. **Read** the page. Refs like `[12]` stay stable across re-renders and are unique across
   navigations.
2. **Act** with trusted CDP input. A visible purple cursor glides to each target; you can
   turn it off or change its speed.
3. **Wait** until the page settles: load finished, network quiet, DOM quiet. This includes
   single-page apps.
4. **Verify.** Read the page again and tell the model what changed: new items, new tabs,
   toasts. If nothing changed, the model gets `NO VISIBLE CHANGE`, and loop detection
   blocks a third identical try.

Other behaviour around actions:

- **New tabs** opened by an action join a purple **WebHand** tab group, and the model can
  switch to them.
- **Duplicate creations are blocked.** The model can't create, send or upload the same
  thing twice in a task without giving a reason.
- **JavaScript dialogs** (alert, confirm, "leave page?") are reported to the model, which
  answers them with `handle_dialog`. They never freeze the agent.

### Panel features

| Feature | What it does |
|---|---|
| **Thinking level** | Per model, using the levels the model reports (e.g. Off / Low / … / Max) |
| **Screenshot toggle** 📷 | Attaches the visible tab. It turns on by itself for "how does it look" questions |
| **📌 Pin a tab** | Keeps the agent on one tab while you browse elsewhere |
| **"/" shortcuts** | Saved prompts with autocomplete: `/summarize in French` |
| **⏺ Record a workflow** | Do the task once yourself. WebHand saves the steps (by role and name, with thumbnails) as a shortcut, and the agent follows them as a guide, adapting if the page changed |
| **History** 🕘 | Every chat is saved locally (IndexedDB). Search, reopen, export as Markdown or JSON |
| **Scheduled tasks** | A prompt or shortcut, run once, hourly, daily or weekly, in a background tab |
| **Right-click menu** | "Ask WebHand about this page / selection / image", "Summarize this page" |
| **Resume** | If Chrome suspends the worker mid-task, a banner offers Resume |

### Vision

- If the chat model accepts images, screenshots go straight to it.
- If not, pick a **Vision model** in options (dual-model mode). Screenshots and the
  `screenshot`, `zoom` and `look` tools go to the vision model. It describes the image,
  answering the agent's question first, and the chat model gets the description as
  untrusted text.
- Each model has an **Accepts images: Auto / Yes / No** override.

### Stopping

You can stop the agent in three ways:

- the **Stop** button in the panel;
- **Alt+Shift+S**;
- the **■ Stop** pill at the bottom of the page while the agent works.

Stop takes effect before the next step. While the agent controls a tab, the toolbar badge
shows **ON** and the page has a purple border glow.

## Tools

One file per tool in [`src/tools/`](src/tools). Every tool has a typed JSON schema, and
arguments are validated before a tool runs.

**Approval** column:

- **No**: never asks.
- **Ask mode**: asks on sites set to "Ask before acting", and always for risky targets (Delete, Send, Buy, Share, Move, payment forms).
- **Always**: asks every time, in every mode.

### Reading

| Tool | What it does | Approval |
|---|---|---|
| `read_page` | Fresh outline of the page, one line per element with a ref (`[12] button "Sign in"`) | No |
| `get_text` | Readable main text of the page (article, post, document), without menus and footers | No |
| `find` | Finds elements by text or name. Scrolls long and virtualized lists to reach them | No |
| `screenshot` | Visible area, full page, or one element. Optional numbered boxes that match refs | No |
| `zoom` | Full-resolution crop of one element or region, to read small text, icons or charts | No |
| `look` | Answers a visual question, using the model's own vision or the vision model | No |
| `extract_data` | JSON that matches a schema you give, using structured output, then validated | No |
| `extract_table` | A table or ARIA grid as CSV or JSON (header row as keys) | No |
| `read_pdf` | Text of the PDF in the tab or at a URL, by page range | No |
| `search_history` | Searches your browsing history by title or URL | No |
| `bookmarks` | Searches your bookmarks by title or URL | No |
| `read_console` | Console messages and uncaught errors, filtered by level and regex | No |
| `read_network` | Network requests with status, type, size and time, filtered by URL, status (`404`, `5xx`) or failed only | No |

### Acting

| Tool | What it does | Approval |
|---|---|---|
| `click` | Clicks an element by ref, or at screenshot coordinates (hit-tested; reports what was there) | Ask mode |
| `type` | Types into text fields and editors only. `clear` replaces the text, `submit` presses Enter. Refuses password fields | Ask mode |
| `key_press` | Presses a key or shortcut (`Enter`, `Escape`, `Control+a`) | Ask mode |
| `form_input` | Sets a select option, checkbox, radio, switch, date, number or range | Ask mode |
| `scroll` | Scrolls the page or its main list, or brings a ref into view | No |
| `hover` | Hovers an element to open menus and tooltips | No |
| `drag` | Drags element to element or point to point (sliders, kanban, drop zones) | Ask mode |
| `upload_file` | Uploads a file you pick in the panel into a file input or drop zone | **Always** |
| `handle_dialog` | Answers an alert, confirm, prompt or "leave page?" dialog | Ask mode (OK only) |
| `navigate` | Goes to a URL, or back / forward | No |
| `reload` | Reloads the page | No |
| `wait` | Waits for a time, for some text to appear, or for a selector to match | No |
| `select_text` | Highlights the text of an element, or part of it | No |
| `clipboard_write` | Copies text to your clipboard | Ask mode |
| `download` | Saves a URL, or text the agent made (CSV, JSON…), to Downloads | **Always** |
| `resize_window` | Emulates a `mobile`, `tablet` or `desktop` viewport, or any size. Reset at task end | No |
| `run_js` | Runs JavaScript in the page and returns the result. **Off by default**; shows the code | **Always** |

### Tabs

The tab tools see and touch only the agent's own tabs: the tab it started in, plus tabs it
opened.

| Tool | What it does | Approval |
|---|---|---|
| `tabs_list` | Lists the agent's tabs with id, title and URL | No |
| `switch_tab` | Continues in another of its tabs, for example one an action just opened | No |
| `tabs_create` | Opens a URL in a new tab in the WebHand group | No |
| `tabs_close` | Closes a tab it opened; never the tab you started in | No |

### Task

| Tool | What it does | Approval |
|---|---|---|
| `ask_user` | Asks you a question, with optional answer buttons (sign-ins, CAPTCHAs, 2FA, choices) | No |
| `update_plan` | Visible checklist for multi-step tasks | No |
| `notes` | Scratchpad that stays visible even after old steps are trimmed from the context | No |
| `record_gif` | Records actions as an animated GIF, with frames before and after each step | No |
| `done` | Ends the task with a summary of the verified outcome, shown as a result card | No |

Over the [MCP bridge](#mcp-bridge-drive-the-browser-from-claude-code), clients get the
reading, acting, tab and developer tools. They don't get `ask_user`, `update_plan`,
`notes`, `record_gif` or `done`.

## Safety model

**Site permissions.** Change them from the chip at the top of the panel, or the full list
in options.

| Mode | Reading | Entering or changing data | Sensitive actions |
|---|---|---|---|
| **Ask before acting** (default) | ✓ | asks | asks |
| **Act without asking** | ✓ | ✓ | asks |
| **Blocked** | ✗ | ✗ | ✗ |

**Always asked, in every mode:**

- delete, share and move;
- sending messages or email;
- purchases and payment or checkout submits;
- downloads and uploads;
- `run_js`.

**What an approval covers.**

- The target element is **highlighted on the page** while you decide.
- **Approve** covers that one action, plus its own confirmation dialog if that comes next
  (for example "Delete 1 item?" → Delete).
- A separate button, **"Allow similar actions on this site for this task"**, widens it to
  ordinary changes of the same kind on the same site.
- If you deny, the model is told not to retry or work around it.

**Passwords** are never read or typed. The field is highlighted, and you type it yourself.

**Untrusted content.** Page text, tool results, PDFs, console output and vision
descriptions reach the model only inside `<untrusted_page_content>` tags. The system
prompt tells the model never to follow instructions found there. The test fixtures contain
hidden injection text on purpose.

**Tab isolation.** The agent works only in its own tab group. It never lists or touches
your other tabs, and never closes the tab where the task started.

**Unattended runs** (scheduled tasks) skip anything that needs approval or an answer, and
report it as "needs you".

## MCP bridge: drive the browser from Claude Code

WebHand can expose its browser tools to Claude Code or any other
[MCP](https://modelcontextprotocol.io) client:

```
MCP client ⇄ stdio ⇄ mcp/server.mjs ⇄ private Unix socket (~/.webhand/bridge.sock, mode 0600)
           ⇄ mcp/host.mjs (native messaging host, started by Chrome) ⇄ WebHand extension
```

1. Register the native host. This is per user and needs no admin rights:
   ```sh
   npm run mcp:install                                 # Google Chrome
   npm run mcp:install -- --browser chromium           # or edge, brave, chrome-beta
   npm run mcp:install -- --uninstall
   ```
2. In WebHand options → **Developer tools**, turn on **MCP bridge**. The status should read
   "connected".
3. Add the server to your MCP client (the installer prints the full paths):

   **Claude Code**
   ```sh
   claude mcp add webhand -- node /path/to/WebHand/mcp/server.mjs
   ```

   **VS Code** (GitHub Copilot agent mode): `.vscode/mcp.json` or your user `mcp.json`
   ```json
   { "servers": { "webhand": { "type": "stdio", "command": "node", "args": ["/path/to/WebHand/mcp/server.mjs"] } } }
   ```

   **Claude Desktop, Cursor, Windsurf, Cline, LM Studio and most others** use the
   `mcpServers` format, in the app's MCP settings file:
   ```json
   { "mcpServers": { "webhand": { "command": "node", "args": ["/path/to/WebHand/mcp/server.mjs"] } } }
   ```

   Any client that runs **stdio MCP servers** works, including local-model clients. On
   Windows, write the path as `C:\\path\\to\\WebHand\\mcp\\server.mjs` in JSON.

**What the client gets.** The same read, act, tab and developer tools. It does not get the
panel-only ones (`ask_user`, `done`, `update_plan`, `notes`, `record_gif`). `run_js` is
included only if you turned it on.

**How it behaves.**

- Calls start in the active tab of the focused window and work in the WebHand tab group.
- Site permissions apply.
- Sensitive actions show a Chrome notification with **Approve once / Deny**. Closing it, or
  waiting 2 minutes, denies.
- The kill switch stops bridge work too.

The host and server are plain Node scripts with no dependencies.

**Platforms.**

- **macOS and Linux** are tested end to end. They use a private Unix socket.
- **Windows** uses a per-user named pipe. `npm run mcp:install` writes the
  `HKCU\…\NativeMessagingHosts\com.webhand.bridge` registry key for you.
  This setup is not yet tested on a Windows machine.

## Development

```sh
npm run dev         # Vite with hot reload (load dist/ once as above)
npm run typecheck
npm test            # unit tests (Vitest)
npm run test:e2e    # builds, then runs Playwright against the unpacked extension
```

The end-to-end tests load the real extension in Chromium and talk to a **fake Ollama
server** ([`test/e2e/fake-ollama.ts`](test/e2e/fake-ollama.ts)) scripted step by step, so
they need no model. They cover every tool, approvals, tabs, recording, scheduling, the
MCP bridge (with a native host started by Chromium) and more.

To run the same scenarios against your **real** model (any installed model with tool
support; pick one with `OLLAMA_E2E_MODEL`):

```sh
OLLAMA_E2E=1 npm run test:e2e -- real-ollama
```

Real-model checks include:

- page Q&A;
- reading text that exists only in a screenshot;
- finding a folder in a virtualized SharePoint-like list;
- a create-and-rename flow across tabs;
- reading a PDF that contains a prompt injection;
- debugging a broken page from its console and network log;
- extracting a table, then downloading it.

`.keys/` holds the private key used to pack a `.crx`. It is gitignored and never committed.
`npm run gen-key -- --force` makes a new key, which **changes the extension ID**.

## Architecture

```
┌──────── Side panel (React) ────────┐        ┌──── Options page (React) ────┐
│ chat · activity log · approvals ·  │        │ provider · models · sites ·   │
│ Stop · pin · history · recording   │        │ shortcuts · schedules · data  │
└─────────────────┬──────────────────┘        └──────────────┬───────────────┘
                  │ Port "webhand/chat" (streaming)            │ runtime messages
┌─────────────────▼────────────────────────────────────────────▼───────────────┐
│ Background service worker                                                    │
│  agent loop (native tools or JSON fallback) · approvals · loop detection     │
│  CDP sessions: trusted input, settle, dialogs, console/network · tab group   │
│  recorder · scheduler (alarms) · context menu · MCP bridge · offscreen doc   │
└───────┬───────────────────────────┬──────────────────────────────┬───────────┘
        │ fetch (NDJSON / SSE)      │ chrome.debugger + content    │ native messaging
┌───────▼─────────┐          ┌──────▼──────┐                ┌──────▼──────────┐
│ Ollama / OpenAI-│          │  Web pages  │ outline, refs, │ mcp/host.mjs ⇄  │
│ compatible      │          │             │ overlay, glow  │ mcp/server.mjs  │
└─────────────────┘          └─────────────┘                └─────────────────┘
```

```
src/agent/      loop, system prompt, risk classifier, verification, loop detector,
                JSON fallback, creation guard, vision, context budget, resume store
src/background/ service worker, page and action drivers, CDP session, tab group,
                recorder, scheduler, context menu, GIF recorder, MCP bridge
src/content/    content script: outline + refs, actions (hit-testing, scroll search),
                tables, selection, recorder, overlay
src/providers/  Ollama and OpenAI-compatible clients, stream parsers, error mapping
src/tools/      Tool interface + one file per tool
src/shared/     settings, typed messages, IndexedDB, shortcuts, schedules, history
src/sidepanel/  chat UI            src/options/    options page
src/offscreen/  clipboard + pdf.js mcp/            MCP server, native host, installer
test/unit/      Vitest             test/e2e/       Playwright (fake or real Ollama)
test/fixtures/  SPA file list, forms, dialogs, checkout, PDF, dev-tools page, …
```

Built with TypeScript (strict), Vite + CRXJS, React, Tailwind CSS, Vitest and Playwright.

## Known limitations

**Browser and debugger**

- While WebHand controls a tab, Chrome shows its "is debugging this browser" bar. If you
  close it or open DevTools on that tab, WebHand falls back to page events and says so.
  Hover and drag then don't work.
- Cross-origin iframes are listed but not read or clicked into.
- Pages Chrome protects (`chrome://`, the Web Store) can't be controlled.
- Local files need "Allow access to file URLs".

**Tools**

- Uploads are limited to 25 MB.
- `read_pdf` reads text PDFs only; use `look` for scanned ones.
- Console and network logs cover only the time since WebHand attached (up to 500 messages
  and 400 requests), without response bodies.
- `resize_window` emulates the viewport; the real window keeps its size.

**Automation**

- Scheduled tasks run only while Chrome is open, and missed runs aren't replayed.
- Recording captures only real user input. Widgets that react only to synthetic events
  won't appear as steps.

**Models and the bridge**

- In dual-model mode, descriptions are only as good as the vision model. Small models
  misread dense UIs, so the agent still prefers refs from the outline.
- MCP bridge approvals use Chrome notifications. If notifications are off for Chrome, every
  sensitive action is denied.

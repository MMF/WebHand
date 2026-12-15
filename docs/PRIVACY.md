# WebHand privacy policy

_Last updated: December 15, 2026_

WebHand is a browser extension that lets an AI model you choose read and act on web pages
for you. **WebHand has no server.** The developer does not collect, receive, store, sell or
share any of your data. There is no analytics, tracking or telemetry.

## What WebHand handles, and where it goes

| Data | Why | Where it goes |
|---|---|---|
| Your messages | To answer and run your tasks | Only to the model provider **you** configure (see below) |
| Page content: URL, title, text, an outline of the page, screenshots | So the model can see the page it works on | Only to the model provider you configure |
| Form values you ask the agent to enter | To fill in forms for you | Typed into the page; sent to your model provider as part of the task |
| Passwords | — | **Never read or typed.** WebHand asks you to type them yourself |
| Settings, API keys, chat history, shortcuts, recorded workflows, schedules | So WebHand works and you can reopen chats | Stored **only in your browser** (`chrome.storage`, IndexedDB). You can export or delete them in Settings → Your data |
| Browsing history and bookmarks | Only if you turn on "Let the agent search my history and bookmarks"; used when a task needs them | Matching entries go to your model provider as part of that task |
| Console and network logs of a page | Only when the agent uses its debugging tools on that page | To your model provider as part of the task |

## Your model provider

By default WebHand uses **Ollama on your own computer** (`http://localhost:11434`). In that
setup nothing leaves your machine.

If you choose a hosted provider in Settings (for example Anthropic, OpenAI, DeepSeek, Google
Gemini, Mistral, Groq, xAI or OpenRouter) and enter your own API key, your messages and
the page content above are sent **directly from your browser to that provider**. They are
handled under that provider's terms and privacy policy. WebHand shows a notice in Settings
when the selected provider is not on your computer.

## MCP bridge (optional)

If you install the local bridge and turn on "MCP bridge", an MCP client you run on your
computer (for example Claude Code) can use WebHand's browser tools. The bridge works only
on your machine, through a private local socket. The client's own provider policies apply
to what it sends to its model.

## Permissions

WebHand asks only for the permissions it needs to act in the browser on your instructions.
History, bookmarks and native messaging are optional: Chrome asks you when you turn those
features on. A full list with reasons is in the project README.

## Use of data

WebHand uses data only to provide its single purpose: an AI agent that helps you with web
pages at your request. Data is never sold, never used for advertising or credit decisions,
and never transferred to anyone except the model provider you choose. That transfer happens
only to carry out your request.

## Deleting your data

In Settings → Your data, separate buttons clear your chat history, recordings, shortcuts and schedules.
Removing the extension deletes everything it stored.

## Contact

Questions or concerns: open an issue at https://github.com/MMF/WebHand/issues.

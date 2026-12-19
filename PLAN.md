# AI Toolbox Extension — v1 Build Plan

## Goal
Ship a fast, local-first Manifest V3 browser extension that unifies search, folders, prompt snippets, bulk export, and context handoff across **ChatGPT, Gemini, Claude, and Grok**.

## Architecture Principles
- **Local-first storage:** Index and store chat text in IndexedDB; never upload raw conversation bodies to external servers.
- **Adapter pattern:** Isolate DOM/API parsing per platform (`chatgpt`, `gemini`, `claude`, `grok`) behind a shared `PlatformAdapter` interface (`src/adapters/types.ts`) so UI selectors can break independently without taking down the extension.
- **Keyboard-first UX:** Global command palette shortcut (`Ctrl/Cmd+Shift+F`, `Ctrl/Cmd+Shift+.`, `Alt+K`) + quick `//` snippet expansion.
- **Browser portability:** Chromium MV3 first, with `src/utils/browser.ts` keeping a clean seam for Firefox.

## File Layout (Manifest V3)
```text
manifest.json                  # MV3 manifest (ChatGPT, Claude, Gemini, Grok)
tsconfig.json                  # Strict TS config (erased by Vite, zero extra deps)
PLAN.md                        # Canonical v1 build plan
src/
├── core/types.ts              # Shared domain types (Chat, Message, Folder, Tag, Prompt, SyncMeta, Search)
├── utils/browser.ts           # Chromium/Firefox WebExtension API shim
├── storage/
│   ├── schema.ts              # Dexie v3 schema (chats, messages, folders, tags, prompts, settings, syncMeta)
│   └── repository.ts          # Typed CRUD + metadata-only cross-origin bridge
├── search/indexer.ts          # MiniSearch full-text engine + deep-link snippets
├── adapters/
│   ├── types.ts               # PlatformAdapter interface
│   ├── registry.ts            # Hostname → adapter resolver
│   ├── chatgpt.ts             # ChatGPT adapter
│   ├── gemini.ts              # Gemini adapter
│   ├── claude.ts              # Claude adapter
│   └── grok.ts                # Grok adapter
├── background/service-worker.js
├── content/
│   ├── main-world.js
│   ├── injector.js
│   └── ui/{search-modal,sidebar,prompt-menu,export-btn}.js
├── db/{db,search-index}.js    # Compatibility facades delegating to src/storage & src/search
├── popup/{popup.html,popup.js,popup.css}
└── styles/shadow.css
```

## Milestones

### Milestone 1: Scaffold & Local Indexer (ChatGPT + Gemini)
- [x] Manifest V3 setup (service worker, content scripts, popup, permissions for all 4 hosts).
- [x] IndexedDB schema for `chats`, `messages`, `folders`, `tags`, `prompts`, `settings`, and `syncMeta`.
- [x] Adapters for ChatGPT (`src/adapters/chatgpt.ts`) and Gemini (`src/adapters/gemini.ts`) to extract IDs, titles, URLs, deep links, and sidebar/composer hooks.
- [x] Unified search modal (`src/content/ui/search-modal.js`) with platform grouping, filter tabs, snippet previews, and one-click jump (`deepLinkUrl`).
- [x] Install dependencies (`npm install`) and run `npm run build` to verify compiled `dist/` bundle.

### Milestone 2: Multi-Platform Parity (Claude + Grok)
- [x] Adapters for Claude (`src/adapters/claude.ts`) and Grok (`src/adapters/grok.ts`).
- [x] Shared folder/subfolder tree (`parentId`) and tag filtering across all 4 platforms in `sidebar.js` and `search-modal.js`.
- [x] Bulk export pipeline (`src/export/zip.ts`, `src/export/exporter.ts`, `export-btn.js`) — Markdown, JSON, TXT, ZIP + code/artifact extraction filter.

### Milestone 3: Context Handoff & Prompt Snippets
- [x] `//` slash-trigger prompt library (`src/content/ui/prompt-menu.js`, `src/prompts/variables.ts`) with `{{placeholder}}` / `{{var=default}}` interpolation across all 4 composers.
- [x] "Carry Chat Forward" context packer (`src/handoff/packer.ts`, `export-btn.js`) — formatted recent-transcript handoff between ChatGPT, Claude, Gemini, and Grok.
- [x] Opt-in encrypted metadata sync (`src/sync/crypto-sync.ts`, WebCrypto AES-GCM-256 + `syncMeta` table) + settings/privacy disclosure screen in `popup.html`.

### Milestone 4: Packaging & Store Readiness
- [x] Error boundaries and graceful selector-fallback handling (`src/utils/safe.ts`, guarded UI init in `injector.js`).
- [x] Automated unit tests (`tests/core.test.mjs` via `npm test`) for variable parser, handoff packer, ZIP builder, exporters, and platform types.
- [x] Build scripts for Chrome/Edge (MV3) and Firefox packaging (`scripts/package.mjs` via `npm run package`) + privacy/permissions checklist (`STORE_CHECKLIST.md`).

## Definition of Done (v1)
- Indexes and searches across all 4 platforms locally with sub-second query response.
- Exports a folder/selection to Markdown/JSON/ZIP without corrupting formatting.
- Zero runtime console errors on fresh install and clean uninstall/data-clear behavior.

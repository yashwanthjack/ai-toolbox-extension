# AI Toolbox v1 — Store Readiness & Privacy Checklist

## Packages
Run:
```bash
npm test
npm run build
npm run package
```
Outputs:
- `release/ai-toolbox-chrome-edge-mv3.zip` (Chrome Web Store / Edge Add-ons)
- `release/ai-toolbox-firefox-mv3.zip` (Firefox Add-ons / AMO, includes `browser_specific_settings.gecko`)

## Permissions Justification (Minimal MV3 Scope)
| Permission | Why It Is Needed |
|---|---|
| `storage` | Store lightweight shared metadata (`folders`, `tags`, `prompts`, chat counts/titles) across origins and local preferences. |
| `tabs` | Route keyboard command (`open-search`) and context menu actions to the active AI tab. |
| `scripting` | Support content-script coordination on approved AI hosts. |
| `contextMenus` | Provide right-click **Search AI Chats (AI Toolbox)** menu item on supported AI sites. |
| Host permissions (`chatgpt.com`, `claude.ai`, `gemini.google.com`, `grok.com`) | Inject the local sidebar, search modal, `//` prompt menu, and export/handoff pill exclusively on supported AI web apps. |

## Privacy Disclosures
- **Raw conversation content stays 100% locally** in the browser's IndexedDB (`AIToolbox`).
- **No external telemetry, analytics, or chat uploads.**
- **Opt-in encrypted metadata sync** (`AES-GCM-256` + `PBKDF2-SHA256`) exports only `folders`, `tags`, `prompts`, and pinned references — never message bodies.
- **Clear All Local Data** in Settings deletes IndexedDB and `storage.local` completely.

## Pre-Submission QA Checklist
- [ ] `npm test` passes (variable parser, handoff packer, ZIP builder, platform types).
- [ ] `npm run build` succeeds with zero errors.
- [ ] Fresh install on Chrome shows zero uncaught console errors on ChatGPT, Claude, Gemini, and Grok.
- [ ] Unified search responds sub-second with 3,000+ local chats indexed.
- [ ] Folder ZIP export opens cleanly in Windows Explorer / macOS Archive Utility / WinRAR.
- [ ] Store screenshots (1280×800): Unified Search, Shared Nested Folders + Tags, `//` Prompt Library, Carry Chat Forward.
- [ ] Privacy policy URL prepared before Chrome Web Store / AMO submission.

# Changelog

All notable changes to **9Router Android** are documented in this file.

## [Unreleased]

## [1.0.7] - Draft (Stage 7: Auto-Accept Setting, In-App Static Site Preview & Automatic Releases)

### Added
- **Change Approval Setting (`src/lib/changeApproval.ts`, `StatsMoreView`, `AgentView`)**: Added persisted `changeApprovalMode` setting in Settings with `Ask every time` (default) and `Accept all` modes. In `Accept all` mode, Build mutations apply immediately without the approval dialog while still creating an Undo checkpoint for every file change (`commitPreparedMutation`). Plan mode stays strictly read-only in both modes, and `AgentView` shows a persistent `Auto-accept on` indicator chip in the header while enabled.
- **In-App Static Site Preview (`src/lib/sitePreview.ts`, `SitePreviewModal`, `FilesView`)**: Added a `Preview site` action for `.html`/`.htm` files and folders containing `index.html` (including the current folder toolbar, list rows, action sheet, editor toolbar, and read-only preview modal). Loads relative assets (CSS, JS, SVG, JSON, nested CSS `url(...)`/`@import`, relative `fetch()`, and multi-page `.html` links) across `Documents/9Router`, Android SAF folders, and IndexedDB while strictly rejecting root-escape paths, with a full-screen toolbar (title, Reload, Open in browser / Share, Close on the Android Back LIFO stack) and a clear JS-execution notice.
- **Automatic Signed Releases on Push (`.github/workflows/android-apk-release.yml`)**: Pushing to `main` automatically computes the next patch tag from the latest `vX.Y.Z` tag, builds and signs the release APK via the unchanged signing pipeline, extracts release notes from the top `CHANGELOG.md` section (falling back to commit subjects), creates the tag, and publishes the GitHub Release—with workflow concurrency, `HEAD`-already-tagged and tag-exists guards, and no `tags` trigger loop.
- **Unit Tests**: Added `tests/changeApproval.test.ts` and `tests/sitePreview.test.ts`.

### Changed
- **Phone-Aware Agent Guidance & CLI Console Help (`AgentView`, `src/lib/shellCommands.ts`)**: Instructed the agent to direct users to the in-app `Preview site` feature in Files instead of desktop commands (`python3 -m http.server`, `npm run dev`, `localhost`), and added an honest Android limitation note to CLI Console `help`.

## [1.0.6] - Draft (Stage 6: New Chat Access, Composer Newline, Android Back Navigation, Structured Chat Rendering & Provider Form Fixes)

### Added
- **Visible New Chat Access (`AgentView`)**: Added a prominent `New Chat` button (icon + label) directly in the main chat header and in the welcoming empty state alongside the recent sessions list, reusing existing session-creation logic while keeping any active stream/agent run undisturbed in its own session with a one-tap banner to return.
- **Native Android Back Navigation (`@capacitor/app`, `src/lib/backNavigation.ts`, `src/App.tsx`)**: Added a single global native-only `backButton` listener backed by a LIFO overlay stack (`useBackOverlay`) and Files folder-up registry with exact priority: close topmost overlay → step up one folder in Files → switch to Agent tab → double-press-to-exit within 2 seconds (never exiting while a stream/agent run is active; no-op on web).
- **Structured Chat Output (`AssistantMessageView`, `src/lib/chatMessageFormat.ts`)**: Added a collapsible, muted `Thinking` block above the answer (collapsed by default once answer text starts; supports Gemini `rawModelParts` thought parts, explicit thinking strings, and OpenAI-compatible `<think>`/`<thinking>`/`<thought>` blocks), per-model attempt sections with provider/model/status/latency chips and compact error details for fallback runs, per-section copy buttons, and horizontal-overflow guards.
- **Provider Form Validation (`src/lib/providerFormValidation.ts`)**: Added pure validation keeping Base URL empty by default (using `https://api.example.com/v1` strictly as a placeholder), making models optional (saving `models: []` / `defaultModel: ''`), showing honest "No models yet" states in `SearchableModelPicker` and `RouterView`, and gracefully skipping zero-model targets in `AgentView`.
- **Expanded Unit Tests**: Added `tests/chatMessageFormat.test.ts`, `tests/providerFormValidation.test.ts`, and `tests/backNavigation.test.ts`.

### Changed
- **Composer Enter Behaviour (`AgentView`)**: Removed Enter-to-send completely so both `Enter` and `Shift+Enter` (and Android soft-keyboard Return via `enterKeyHint="enter"`) insert newlines in an auto-growing textarea (LTR/RTL); sending happens exclusively via the in-chat Send button (and existing slash commands).

## [1.0.5] - Draft (Stage 5: Searchable Models, Keep-Alive Tabs, SAF Workspace, File Manager & CLI Console)

### Added
- **Shared Searchable Model Picker (`SearchableModelPicker`, `src/lib/modelPickerState.ts`)**: Replaced plain model dropdowns and lists across `RouterView` (provider default model + combo tiers) and `AgentView` (route sheet) with one shared searchable picker featuring live case-insensitive substring filtering across model ID and display name, per-provider persisted Favourites (star/pin), a persisted Recent group (last 5 models actually used), and the full fetched list below.
- **Keep-Alive Tabs & Background Run Indicator (`src/App.tsx`)**: Main tabs (`Agent`, `Files`, `Router`, `Stats`) now stay mounted once first visited and hide via CSS (`hidden`), preventing tab switches from aborting in-flight streams or agent tool loops. Added a subtle pulsing indicator on the Agent tab button while a run is active.
- **Android SAF User-Picked Workspace Folder (`SafTreeWorkspaceBackend` via `@daniele-rolli/capacitor-scoped-storage`)**: Added a third `WorkspaceBackend` implementation supporting `ACTION_OPEN_DOCUMENT_TREE` with persistable URI permissions (`takePersistableUriPermission`), exposed via "Choose workspace folder" in both Files and Settings, with non-destructive file-copy switching, startup grant verification, re-pick banner fallback if a grant is revoked, and honest Android SAF scope copy. `Documents/9Router` remains the default root.
- **Full File Manager & Highlighted Code Editor (`FilesView`, `HighlightedCodeEditor`)**: Added breadcrumb folder navigation, persisted sorting (name/date/size), detailed rows (type icon, size or folder item count, modified date), multi-select with batch Delete, Share (`shareMultipleWorkspaceFiles`), and ZIP export (`exportSelectedNodesAsZip`), per-item Rename, Move (cut → paste), and Properties sheet (including line/word counts for text files). Upgraded the editor with line numbers, monospace typography, and live syntax highlighting reusing `CodeSyntaxHighlighter` with zero duplication.
- **Workspace CLI Console (`FilesConsoleSheet`, `src/lib/shellCommands.ts`)**: Added a toggleable bottom-sheet CLI console with command history (`ArrowUp`/`ArrowDown`) supporting `ls`, `cd`, `pwd`, `cat`, `head -n N`, `touch`, `mkdir`, `rm`, `mv`, `cp`, `find`, `grep`, `clear`, and `help` against the active workspace backend with immediate UI synchronization.
- **Expanded Unit Tests**: Added `tests/modelPicker.test.ts`, `tests/shellCommands.test.ts`, and `resolveSafRelativePath` coverage in `tests/workspaceStorage.test.ts`.

## [1.0.4] - Draft (Stage 4: Streaming Chat, Token-Budget History & Code Splitting)

### Added
- **Streaming Plain Chat Mode (`routeChatStreamRequest`, `src/lib/sseParser.ts`)**: Streams tokens incrementally in plain chat mode (`agentMode === 'off'`) for both OpenAI-compatible providers (`stream: true`, `stream_options: { include_usage: true }`) and Gemini (`streamGenerateContent?alt=sse`), with real `AbortController` stream cancellation from the Stop button while preserving partial text. Fallback retries remain active before the first token and stop silently restarting once tokens have been emitted.
- **Token-Budget History (`src/lib/historyBudget.ts`)**: Replaced the fixed `.slice(-14)` window with an estimated ~24,000-token budget (`chars/4` estimate) across chat and agent modes, preserving at least the last 4 messages and never splitting assistant tool-call / tool-result pairs.
- **Route-Level Code Splitting (`React.lazy` + `Suspense`)**: Lazy-loaded `FilesView`, `RouterView`, `StatsMoreView`, and `About` out of the initial chat bundle so startup loads the chat view first.
- **Expanded Unit Tests**: Added `tests/sseParser.test.ts` and `tests/historyBudget.test.ts`.

## [1.0.3] - Stage 3: Signed Release APK Pipeline, Tests & Docs

### Added
- **Signed Release APK Pipeline (CI)**: Replaced debug APK releases with a signed release workflow using `assembleRelease`, `zipalign`, `apksigner sign`, `apksigner verify --print-certs`, and `aapt2 dump badging` verification. Fails clearly if any signing secret is missing and never falls back to a debug APK.
- **Tag-Driven Android Versioning**: Automatically sets `versionName` from the Git tag (stripping leading `v`) and `versionCode` from `GITHUB_RUN_NUMBER` in the CI-generated `android/app/build.gradle`.
- **Unit Test Suite (`npm test`)**: Added Node built-in test runner suite via `tsx --test tests/*.test.ts` covering `diffUtils.computeLineDiff`, `workspaceStorage.normalizeWorkspacePathStrict`, and `cryptoVault` (PBKDF2 round-trip, wrong-password lock/decrypt errors, and legacy `aes:` payload decryption).
- **CI Quality Gate**: Runs `npm run lint`, `npm test`, and `npm run build` on every push to `main` and as a required prerequisite before building tagged APKs.
- **Documentation & Repo Hygiene**: Added `README.md` and `CHANGELOG.md`, removed the committed `9router-android-release.zip` artifact, expanded `.gitignore` (`*.zip`, `*.keystore`, `release.keystore`, `android/`), and updated `package.json` to `9router-android` (`1.0.2`).

## [1.0.2] - Stage 2: Native Filesystem Workspace & Hardened Key Vault

### Added
- **Unified Workspace Storage (`WorkspaceBackend`)**: Real Android filesystem storage under `Documents/9Router` via `@capacitor/filesystem` on native builds, with unchanged IndexedDB fallback on web.
- **Native File Import**: Uses `@capawesome/capacitor-file-picker` on native Android and removes all `showDirectoryPicker` reliance from the native path.
- **Strict Path Traversal Guard**: Rejects `..` escapes, null bytes, URL schemes, and drive prefixes across agent tools, file creation, and ZIP imports.
- **One-Time Non-Destructive File Migration**: Prompts on first native launch to copy existing IndexedDB files into `Documents/9Router` without deleting the IndexedDB copy.
- **Two-Layer Key Vault**: Stores native device seeds in Android Keystore via `capacitor-secure-storage-plugin@^0.12.0` and adds optional PBKDF2-HMAC-SHA-256 (310,000 iterations, random 16-byte salt) master-password protection with cold-start unlock and lossless migrations.

## [1.0.1] - Stage 1: Client-Side Routing Engine

### Changed
- **Direct Client-Side Engine (`src/lib/routerEngine.ts`)**: Replaced all `/api/*` server fetches in `AgentView` and `RouterView` with direct client-side provider calls so chat, tool calling, health checks, model discovery, and audio transcription work inside the standalone APK with no backend server.
- **Honest BYOK Gemini**: Removed silent server `GEMINI_API_KEY` fallback; built-in Gemini now uses the user's own locally encrypted key like every other provider.
- **Capacitor 7 & CI Fixes**: Pinned `@capacitor/core`, `@capacitor/cli`, and `@capacitor/android` (`^7`) in `package.json` and fixed Android SDK setup in GitHub Actions.

## [1.0.0] - Initial Capacitor Android Build

### Added
- Initial **9Router Android** React 19 + Vite + TypeScript + Tailwind + Capacitor 7 mobile PWA and Android APK wrapper.
- Multi-provider router with key pools, Round-Robin/Priority strategies, and multi-tier fallback Combos.
- Coding agent with Plan (read-only) and Build modes, line-diff approval cards, file checkpoints/undo, `@mentions`, `/slash` commands, and prompt history.
- Bilingual Persian (RTL) and English (LTR) Material You UI with light/dark themes and About section.

# 9Router Android

**9Router Android** is a mobile coding agent and multi-provider BYOK (Bring Your Own Key) AI router built with React 19, Vite, TypeScript, Tailwind CSS, and Capacitor 7. It runs as a native Android APK (with full PWA browser fallback) and connects directly to AI providers from your device — no backend proxy required.

## Features

- **Multi-Provider BYOK Routing & Fallback**: Configure Gemini, OpenAI-compatible endpoints (OpenRouter, Groq, DeepSeek, Mistral, Cloudflare Workers, self-hosted gateways), key pools with Round-Robin or Priority strategies, automatic rate-limit cooldowns, and multi-tier Combos with Fallback / Round-Robin / Fastest-Healthy routing.
- **Agent Plan & Build Modes**:
  - **Plan mode**: strictly read-only inspection (`list_files`, `read_file`, `search_files`).
  - **Build mode**: proposes edits (`write_file`, `patch_file`, `delete_file`, `create_folder`) with line-by-line diff previews, mandatory user confirmation (or per-session auto-approve), automatic checkpoints, and one-tap Undo.
- **Fast Mobile Context Controls**: `@file` mentions, `/slash` quick commands, prompt history search, image/text attachments, and voice transcription (on OpenAI-compatible providers).
- **Real Workspace on Android (`Documents/9Router`)**: On Android native builds, workspace files live as real UTF-8 files under `Documents/9Router` via `@capacitor/filesystem`, with native phone file import via `@capawesome/capacitor-file-picker` and ZIP export. On web browsers, falls back to IndexedDB.
- **Two-Layer Key Vault**:
  - **Layer 1 (Device Seed)**: Android Keystore-backed storage via `capacitor-secure-storage-plugin` on native builds (localStorage convenience fallback on web).
  - **Layer 2 (Optional Master Password)**: PBKDF2-HMAC-SHA-256 (310,000 iterations, random 16-byte salt per secret) with cold-start unlock screen and lossless key migration.
- **Bilingual EN / FA (LTR / RTL)**: Full English and Persian interface with Material You light/dark themes and tonal accent seeds.

## Installation (Android)

1. Download the signed **`9Router-Android.apk`** from the [GitHub Releases](https://github.com/mohsen-niksirat/9router/releases) page.
2. Enable **Install unknown apps** for your browser or file manager if prompted by Android.
3. Open `9Router-Android.apk` to install.

> **Important (Upgrading from older debug builds):** Earlier builds (`v1.0.0`–`v1.0.2` debug APKs) were signed with an ephemeral debug certificate. Android requires a **one-time uninstall** of any previous debug build before installing a signed release APK because the signing key changed. Future signed releases will upgrade cleanly in place.

## Local Development & Build

### Prerequisites
- Node.js 22+
- JDK 21 and Android SDK (only required for local APK builds)

### Commands

```bash
# Install dependencies
npm install --legacy-peer-deps

# Typecheck (lint)
npm run lint

# Run unit tests (Node built-in test runner via tsx)
npm test

# Build static production web bundle (dist/)
npm run build

# Run local web dev preview
npm run dev
```

### Building an Android Project Locally

The `android/` directory is generated on demand via Capacitor and is not committed to git:

```bash
npm run build
npx cap add android
npx cap sync android
cd android && ./gradlew assembleRelease
```

### Signed Release CI Secrets

Tag pushes (`v*`) run `lint`, `test`, and `build`, then generate a signed, zipaligned, and `apksigner`-verified release APK. Configure these four repository secrets under **Settings → Secrets and variables → Actions**:

- `ANDROID_KEYSTORE_BASE64`: Base64-encoded `.keystore` / `.jks` file
- `ANDROID_KEY_ALIAS`: Key alias inside the keystore
- `ANDROID_KEYSTORE_PASSWORD`: Keystore password
- `ANDROID_KEY_PASSWORD`: Private key password

## Architecture Notes

- **Fully Client-Side Engine (No Server Inside APK)**: All chat completions, tool calls, health checks, model discovery, and audio transcription run directly from the client in `src/lib/routerEngine.ts` using your own decrypted keys (with Capacitor's native HTTP bridge enabled so CORS does not block mobile requests). `server.ts` exists only for local web preview development and is never used inside the APK.
- **Honest Android Scoped Storage Limits**: 9Router Android respects Android Scoped Storage and intentionally does **not** request `MANAGE_EXTERNAL_STORAGE` or unrestricted full-phone disk access. Real filesystem access on Android consists of:
  1. The app's visible workspace directory: `Documents/9Router` (accessible via Android Files and USB).
  2. Individual files the user explicitly imports through Android's native file picker.
  All workspace paths are strictly normalized and any `..` traversal, null byte, URL scheme, or drive prefix is rejected.

## Creator & Related Projects

Created by **Mohsen Niksirat** (inspired by the 9Router concept — independent developer of the bots, web client, and this Android app):

- GitHub: [github.com/mohsen-niksirat](https://github.com/mohsen-niksirat)
- Telegram Channel: [t.me/MyLeitner](https://t.me/MyLeitner)

Related sibling projects:
- [`mohsen-niksirat/9router`](https://github.com/mohsen-niksirat/9router) — Browser web client for multi-provider keys
- [`mohsen-niksirat/9router-cf-bot`](https://github.com/mohsen-niksirat/9router-cf-bot) — Serverless Cloudflare Workers bot
- [`mohsen-niksirat/9router_TG_Bot`](https://github.com/mohsen-niksirat/9router_TG_Bot) — Telegram Bot & Mini App client

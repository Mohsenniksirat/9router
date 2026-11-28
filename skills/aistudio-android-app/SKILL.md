---
name: aistudio-android-app
description: End-to-end engineering playbook for building installable Android apps (Material You PWA + Capacitor 7 native APK + automated GitHub Actions tagged Releases) inside Google AI Studio Build. Encodes hard-won fixes for Vite 8 HMR WebSockets, lockfile-less GitHub runners, broken setup-android SDK actions, RTL/LTR mobile UX, local file-agent workspaces, and server-side security.
---

# Building Android Apps in Google AI Studio (`aistudio.google.com`)

Google AI Studio's web workspace runs a Node.js + Vite/Express sandbox on port `3000` without Java, Gradle, Android SDK, or direct `git push` access. To ship a real, installable Android application from AI Studio with zero dead-ends, use the **Dual-Delivery Architecture**:

1. **Instant Android PWA** — Works immediately in AI Studio preview and installs natively from Chrome on Android (`vite-plugin-pwa`, offline support, Material You mobile UI).
2. **Automated Native Android APK via Capacitor 7 + GitHub Actions** — Ships `capacitor.config.json` and a battle-tested `.github/workflows/android-apk-release.yml` so pushing a git tag (e.g. `v1.0.0`) or triggering a manual run compiles and publishes a downloadable `.apk` GitHub Release automatically.

---

## 1. Critical Bugs & Mandatory Fixes (Do Not Repeat These!)

### Fix 1: Vite 8 `WebSocket closed without opened` in AI Studio Preview
**Symptom**: Console error `Error: WebSocket closed without opened.` at `/@vite/client` even when `hmr: false` (`DISABLE_HMR=true`).  
**Cause**: Vite 8 still serves `/@vite/client` and unconditionally invokes `transport.connect(createHMRHandler(handleMessage));`.  
**Solution**: In `server.ts`, intercept `GET /@vite/client` **before** mounting `vite.middlewares`:

```ts
if (process.env.NODE_ENV !== 'production') {
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });

  if (process.env.DISABLE_HMR === 'true') {
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) return next();
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled */'
        );
        res.type('application/javascript').send(patched);
      } catch (err) {
        next(err);
      }
    });
  }

  app.use(vite.middlewares);
}
```

### Fix 2: GitHub Actions `setup-node@v4` Failing Without `package-lock.json`
**Symptom**: `Error: Dependencies lock file is not found ... Supported file patterns: package-lock.json,npm-shrinkwrap.json,yarn.lock`.  
**Cause**: AI Studio projects synced to GitHub often do not include `package-lock.json`, causing `cache: 'npm'` to crash before installing dependencies.  
**Solution**:
- **Never** set `cache: 'npm'` in `actions/setup-node@v4` unless a lockfile is guaranteed committed.
- Use `npm install --legacy-peer-deps --no-audit --no-fund` so modern React 19 / Vite 8 / TypeScript 7 stacks do not fail on peer dependency warnings.

### Fix 3: `android-actions/setup-android@v3` Failing on Removed `tools` Package
**Symptom**:
```text
Warning: Failed to find package 'tools'
Error: The process '/usr/local/lib/android/sdk/cmdline-tools/16.0/bin/sdkmanager' failed with exit code 1
```
**Cause**: `android-actions/setup-android@v3` downgrades `cmdline-tools` and tries to install the legacy `tools` package that Google removed from Android SDK repositories.  
**Solution**: **Do NOT use `android-actions/setup-android@v3`**. GitHub's `ubuntu-latest` runner already ships with the Android SDK preinstalled at `/usr/local/lib/android/sdk`. Simply export `ANDROID_HOME` and accept licenses directly:

```yaml
- name: Configure preinstalled Android SDK
  run: |
    SDK_ROOT="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
    echo "ANDROID_HOME=$SDK_ROOT" >> "$GITHUB_ENV"
    echo "ANDROID_SDK_ROOT=$SDK_ROOT" >> "$GITHUB_ENV"
    yes | "$SDK_ROOT/cmdline-tools/latest/bin/sdkmanager" --licenses > /dev/null 2>&1 || true
```

### Fix 4: Capacitor 7 + Java 21 Alignment
- Pair **Node 22**, **JDK 21 (`temurin`)**, and **Capacitor 7** (`@capacitor/core@^7 @capacitor/cli@^7 @capacitor/android@^7`).
- Install Capacitor with `--no-save --legacy-peer-deps` inside CI so AI Studio's lightweight `package.json` stays clean and fast.
- Note that inside a standalone offline APK (`webDir: "dist"`), relative `/api/*` calls will not reach an Express backend unless you either point API calls to a deployed server URL (`VITE_API_BASE_URL` / user-configured gateway) or handle requests directly via user-configured HTTPS endpoints. Design Android apps to handle offline/standalone mode gracefully.

### Fix 5: TypeScript & Vite PWA Typing Gotchas
- Add `"vite-plugin-pwa/client"` to `tsconfig.json` → `compilerOptions.types` so `virtual:pwa-register` compiles cleanly.
- In React 19, `<input webkitdirectory="true" />` is already recognized; do **not** add unnecessary `@ts-expect-error` comments (they fail `tsc --noEmit` with "Unused '@ts-expect-error' directive").
- Always verify with **both** production build (`npm run build`) and type-check (`npm run lint` / `tsc --noEmit`).

### Fix 6: `Unexpected token '<', "<!doctype "... is not valid JSON` Inside Standalone APK
**Symptom**: Every button that calls `/api/*` (Health Ping, Discover Models, Chat) fails inside the compiled Android APK with `Unexpected token '<', "<!doctype "... is not valid JSON`.  
**Cause**: A Capacitor APK bundles only the static `dist/` frontend — there is **no Express Node.js backend** running inside the phone! Relative `/api/*` requests fall back to `index.html`, returning HTML instead of JSON.  
**Solution (Mandatory for Every AI Studio → Capacitor App)**:
1. Enable Capacitor's native HTTP plugin in `capacitor.config.json` so `fetch('https://...')` runs through Android's native `HttpURLConnection` with **zero CORS restrictions**:
   ```json
   "plugins": {
     "CapacitorHttp": {
       "enabled": true
     }
   }
   ```
2. Build a **Hybrid Transport Layer** (`clientRouter.ts`):
   - Detect `window.Capacitor?.isNativePlatform?.()` or check `GET /api/health` (verifying `content-type: application/json`).
   - When the Express backend is present (AI Studio Web Preview / hosted full-stack), use `/api/*`.
   - When running standalone inside the Android APK (no backend), call external HTTPS APIs (`baseUrl/models`, `baseUrl/chat/completions`, etc.) **directly from the client** via native `CapacitorHttp`.
   - Always parse responses safely (`res.text()` → check for `<!doctype` / `<html` before `JSON.parse`) and display errors in an always-visible floating toast + inline card status so buttons never appear unresponsive.

---

## 2. Production-Ready Capacitor + GitHub Actions Templates

### `/capacitor.config.json`
```json
{
  "appId": "com.example.myapp",
  "appName": "My Android App",
  "webDir": "dist",
  "plugins": {
    "CapacitorHttp": {
      "enabled": true
    }
  },
  "android": {
    "allowMixedContent": false,
    "captureInput": true,
    "webContentsDebuggingEnabled": false
  }
}
```

### `/.github/workflows/android-apk-release.yml`
```yaml
name: Build & Release Android APK

on:
  push:
    tags:
      - 'v*'
  workflow_dispatch:
    inputs:
      release_tag:
        description: 'Release tag name (e.g. v1.0.0)'
        required: true
        default: 'v1.0.0'

permissions:
  contents: write

jobs:
  build-android-apk:
    runs-on: ubuntu-latest

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js 22
        uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Setup Java 21 (JDK)
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '21'

      - name: Configure preinstalled Android SDK
        run: |
          SDK_ROOT="${ANDROID_HOME:-/usr/local/lib/android/sdk}"
          echo "ANDROID_HOME=$SDK_ROOT" >> "$GITHUB_ENV"
          echo "ANDROID_SDK_ROOT=$SDK_ROOT" >> "$GITHUB_ENV"
          yes | "$SDK_ROOT/cmdline-tools/latest/bin/sdkmanager" --licenses > /dev/null 2>&1 || true

      - name: Install dependencies & build web bundle
        run: |
          npm install --legacy-peer-deps --no-audit --no-fund
          npm run build

      - name: Initialize Capacitor Android project
        run: |
          npm install --no-save --legacy-peer-deps --no-audit --no-fund @capacitor/core@^7 @capacitor/cli@^7 @capacitor/android@^7
          if [ ! -d "android" ]; then
            npx cap add android
          fi
          npx cap sync android

      - name: Build Android APK
        working-directory: android
        run: |
          chmod +x gradlew
          ./gradlew assembleDebug

      - name: Prepare APK artifact
        run: |
          mkdir -p release-artifacts
          cp android/app/build/outputs/apk/debug/app-debug.apk release-artifacts/App-Android.apk

      - name: Upload APK build artifact
        uses: actions/upload-artifact@v4
        with:
          name: App-Android-APK
          path: release-artifacts/App-Android.apk

      - name: Create GitHub Release with APK
        uses: softprops/action-gh-release@v2
        with:
          tag_name: ${{ github.event_name == 'workflow_dispatch' && inputs.release_tag || github.ref_name }}
          name: "App Android ${{ github.event_name == 'workflow_dispatch' && inputs.release_tag || github.ref_name }}"
          draft: false
          prerelease: false
          files: |
            release-artifacts/App-Android.apk
```

---

## 3. Android PWA & Mobile UI Checklist

- **Icons & Manifest**: Generate valid PNG icons (`pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, `apple-touch-icon.png`) in `/public` and configure `VitePWA` with `display: 'standalone'`, `registerType: 'autoUpdate'`, and font/asset runtime caching.
- **Material You Dual Theme (Tailwind v4)**:
  - Add `@custom-variant dark (&:where(.dark, .dark *));` in `src/index.css` so manual Dark/Light toggling works reliably alongside CSS tonal seed variables.
  - Keep `theme-color` `<meta>` synced with dark/light surface colors.
- **RTL & Bilingual Support (Persian / Arabic + English)**:
  - Toggle `document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr'` and `lang`.
  - Load `Vazirmatn` + `Plus Jakarta Sans` + `JetBrains Mono`.
  - Use logical Tailwind utilities (`ps-`, `pe-`, `ms-`, `me-`, `start-`, `end-`, `border-s`, `border-e`, `text-start`) and add `dir="ltr"` on file paths, URLs, diffs, code blocks, and API models.
- **Touch Ergonomics**:
  - Every interactive button/row must be at least `40px–44px` tall.
  - Use a bottom navigation bar (`h-16` + safe-area inset) on mobile and a sleek sidebar on `lg:` desktop.
  - Use bottom-sheet modals on mobile (`items-end sm:items-center`).
  - Avoid `window.alert`, `window.confirm`, and `window.open` (blocked inside AI Studio iframes and bad UX on Android WebView).

---

## 4. Android File Access & Local Agent Pattern

Browsers and WebViews restrict raw filesystem access on Android. Deliver an **OpenCode / Antigravity-grade** local file experience cleanly with a layered bridge:

1. **IndexedDB Virtual Workspace** — Instant read/write/search/checkpoints offline on every Android phone.
2. **Fast Native Import/Export** — Hidden `<input type="file" multiple>` + `<input type="file" multiple webkitdirectory="true">` + `JSZip` workspace export + `navigator.share` for Android share sheet.
3. **Optional Direct Folder Sync** — Feature-detect `window.showDirectoryPicker` for desktop/supported Chromium browsers without breaking Android mobile.
4. **Mandatory Human-in-the-Loop Gate** — For any AI agent file mutation (`write_file`, `patch_file`, `delete_file`, `create_folder`), compute a unified diff first and block execution behind a mandatory user confirmation dialog, plus save pre-edit snapshots (`checkpoints`) for 1-tap Undo.

---

## 5. Security & Sandbox Discipline

- **Server-Side Keys Only**: Keep `GEMINI_API_KEY` strictly in `process.env` on Express `/api/*` routes; never add an API-key input box for the app's own built-in Gemini key.
- **User Custom Providers**: Encrypt user-supplied third-party keys locally with Web Crypto (`AES-GCM`), and validate all custom `baseUrl` endpoints server-side against SSRF (enforce `https://` and resolve DNS to block loopback, link-local, metadata `169.254.169.254`, and private RFC1918 IP ranges).
- **Safe Rendering**: Render Markdown with `react-markdown` + `remark-gfm` (never `dangerouslySetInnerHTML`), and always add `rel="noopener noreferrer"` on external links.
- **Honest Capability Boundaries**: Never claim you pushed to GitHub or compiled a binary `.apk` inside AI Studio's Node sandbox. Instead, ship the root release archive + Capacitor config + GitHub Actions workflow and give exact 1-step instructions to trigger the tagged Release.

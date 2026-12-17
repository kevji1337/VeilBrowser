# VeilBrowser — Project & Agent Guidelines

## Project Overview
**VeilBrowser** is a 100% local, open-source antidetect browser profile manager for Windows 10/11 built with:
- **Desktop shell:** Electron 45 (bundled Node.js 24, `node:sqlite`) + `electron-vite` + React 19 + TypeScript + Tailwind CSS v4.
- **Browser engines:**
  - `chromium` via `patchright` (primary: unpacked extensions, CDP automation, deterministic WebGL/Canvas/Audio/hardware stealth injection in `src/engines/chromium-stealth.ts`, local HTTP/SOCKS5 auth proxy tunnel in `src/core/proxy-tunnel.ts`).
  - `camoufox` via `camoufox-js` + `playwright-core` (Firefox C++ antidetect engine).
- **Storage:** Local SQLite (`data/anty.sqlite`, WAL mode) with AES-256-GCM encrypted proxy credentials.

## Mandatory Build & Verification Workflow
1. **Always build after any code change:**
   - Run `npm run typecheck` and `npm run build` (or `npm run pack:win` when updating the standalone `.exe`).
   - If `dist/VeilBrowser/VeilBrowser.exe` is currently running and locked by Windows, update `dist/VeilBrowser/resources/app/out/` so the packaged app stays in sync.
2. **Run automated tests** (`npm test`) after touching `src/core/`, `src/db/`, `src/engines/`, or `src/runner/`.
3. **Never commit runtime data or secrets:** `data/`, `dist/`, `out/`, `node_modules/`, and `.env` must remain in `.gitignore`.

## UI & Modern Web Standards
- **Runtime target:** Electron 45 (Chromium 140+). Modern Baseline & Newly Available Chromium APIs (`<dialog>` + `showModal()` + `closedby="any"`, `::backdrop`, `dvh`, `overscroll-behavior: contain`) are natively supported without legacy polyfills.
- **Modals & Dialogs:**
  - Always use native `<dialog>` via `ModalDialog` / `ConfirmDialog` in `src/renderer/src/components/ui.tsx`.
  - Never use browser-native `window.confirm()`, `window.alert()`, or `window.prompt()`.
  - Destructive confirmations must focus the safe action (`Отмена`) by default.
  - All modals must adapt cleanly to any window height (`max-h-[min(88dvh,780px)]`, fixed header + scrollable body + fixed footer).
- **Controls:** Always use custom dark-themed `CustomCheckbox`, `CustomSelect`, and `ToggleSwitch` components from `src/renderer/src/components/ui.tsx`.

## Antidetect & Engine Rules
- **Stable fingerprints:** Generate once per profile via `fingerprint-generator` (`src/core/fingerprint.ts`) with a persistent per-profile `noiseSeed`. Never randomize on restart unless the user explicitly clicks "Новый отпечаток".
- **No unsupported Chrome flags:** Never pass `--no-sandbox` or `--disable-blink-features=AutomationControlled` (causes Chrome warning infobars; Patchright + `chromium-stealth.ts` handle stealth silently).
- **Proxy auth:** All Chromium HTTP/HTTPS/SOCKS5 proxies with credentials must route through `src/core/proxy-tunnel.ts` on `127.0.0.1` so Chrome never shows auth popups.
- **Graceful shutdown on Windows:** Always stop profiles via the runner's local `POST /shutdown` control server first so cookies and IndexedDB flush cleanly, falling back to `taskkill /PID <pid> /T /F` only on timeout.

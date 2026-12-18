<p align="center">
  <img src="public/avatar.png" width="116" height="116" alt="VeilBrowser Logo" />
</p>

<h1 align="center">VeilBrowser</h1>

<p align="center">
  <strong>Open-source, 100% local antidetect browser profile manager for Windows</strong><br/>
  Dual-engine (<strong>Chromium / Patchright</strong> + <strong>Camoufox / Firefox</strong>) · Built-in HTTP & SOCKS5 Auth Tunnel · Verified Stealth · Unlimited Local Profiles
</p>

<p align="center">
  <a href="https://github.com/kevji1337/VeilBrowser/actions/workflows/ci.yml">
    <img src="https://github.com/kevji1337/VeilBrowser/actions/workflows/ci.yml/badge.svg" alt="CI" />
  </a>
  <img src="https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white" alt="Electron 45" />
  <img src="https://img.shields.io/badge/Node.js-24%20(node%3Asqlite)-339933?logo=node.js&logoColor=white" alt="Node 24" />
  <img src="https://img.shields.io/badge/Engines-Chromium%20%2B%20Camoufox-6366f1" alt="Dual Engine" />
  <img src="https://img.shields.io/badge/Live%20Audit-20%2F20%20Passed-10b981" alt="Live Audit 20/20" />
  <img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License" />
</p>

---

## Why VeilBrowser?

Commercial antidetect browsers (**Dolphin Anty**, **AdsPower**, **GoLogin**, **Octo**) charge \$89–\$299/month, cap free profiles to 5–10, and sync your cookies/sessions through third-party cloud servers.

**VeilBrowser** is a native Windows desktop app that runs **100% locally** with zero limits, zero telemetry, AES-256-GCM encrypted proxy credentials, and both **Chromium (Patchright)** and **Camoufox (C++ Firefox)** engines side by side.

### VeilBrowser vs Commercial Antidetect Browsers

| Feature | **VeilBrowser (OSS)** | Dolphin Anty | AdsPower / GoLogin |
|---|:---:|:---:|:---:|
| Price | **Free (MIT)** | \$89+/mo (10 free) | \$50–\$100+/mo |
| Profile Limit | **Unlimited** | Tier-capped | Tier-capped |
| Data Storage | **100% Local SQLite** | Cloud sync | Cloud sync |
| Dual Engine (Chromium + Camoufox C++) | **Yes** | Chromium only | Chromium only |
| Built-in HTTP & SOCKS5 Auth Tunnel | **Yes (zero popups)** | Yes | Yes |
| Local REST API + Bot SDK | **Included** | Paid plans | Paid plans |
| Cookie Import / Export (JSON + Netscape) | **Yes (live CDP + offline)** | Yes | Yes |
| Built-in Cookie Robot (Warmup) | **Yes** | Yes | Yes |
| Window Synchronizer + Tile Layout | **Yes (with human jitter)** | No | AdsPower only |
| One-Click IP Rotation (`change_ip_url`) | **Yes** | Yes | Yes |
| Portable ZIP Export / Import | **Yes** | Limited | Limited |
| Live Antidetect Audit Suite | **`node scripts/live-audit.js`** | Closed source | Closed source |

---

## Verified Antidetect Protection (20/20 Adversarial Live Audit Checks)

VeilBrowser includes an automated live runtime audit (`scripts/live-audit.js`) that launches real Chrome and verifies every modern anti-bot vector in the page's **MAIN world**:

- **UA & Client Hints Alignment:** Dynamically reads the installed Chrome binary version via CDP (`Browser.getVersion`) and synchronizes `User-Agent`, `Sec-CH-UA*`, `navigator.userAgentData.getHighEntropyValues()`, and weighted `Accept-Language` (`Emulation.setUserAgentOverride`).
- **WebGL + WebGPU Alignment:** Spoofs `UNMASKED_VENDOR_WEBGL` / `UNMASKED_RENDERER_WEBGL` (WebGL1 & WebGL2) **and** `navigator.gpu.requestAdapter().info` with OS-consistent NVIDIA / AMD / Intel Direct3D11 GPUs.
- **Dedicated Worker & OffscreenCanvas Parity:** Wraps `blob:` and same-origin `Worker` instances with a lightweight stealth preamble so `Worker.navigator` and `OffscreenCanvas` WebGL match the main thread (defeats CreepJS worker-scope lie detection).
- **Cross-Realm `Function.prototype.toString` & Native Metadata:** Shares a non-enumerable `WeakMap` across same-origin realms (`Symbol.for`), preserves exact `.name` and `.length` on every patched method/getter, and sets `navigator.webdriver === false`.
- **Idempotent, Non-Mutating Canvas & Consistent Audio:** Clones canvases offscreen before applying deterministic per-profile seeded noise (`toDataURL`, `toBlob`, `OffscreenCanvas.convertToBlob`) so consecutive calls return identical hashes; aligns `AudioBuffer.getChannelData`, `copyFromChannel`, and `AnalyserNode.getFloatFrequencyData`.
- **Network, DNS & WebRTC Hardening:** Routes Chromium HTTP/HTTPS/SOCKS5 auth through a raw-TCP CONNECT local tunnel (preserving native Chrome TLS/JA3/JA4 & HTTP/2 fingerprints), blocks DNS/QUIC leaks (`--host-resolver-rules`, `--disable-quic`, `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`), and never pre-grants `geolocation` permission (`prompt`).
- **Camoufox Stability:** Pins per-profile `canvas:seed`, `audio:seed`, `fonts:spacing_seed`, and WebGL config across restarts, disables Firefox DoH bypass (`network.trr.mode: 5`), and passes `viewport: null`.
- **Stealth v3 Hardware & Sensors:** Deterministic `ClientRects` micro-noise (`Element` & `Range`), spoofed `MediaDevices.prototype.enumerateDevices()` with 64-hex per-profile IDs, OS-consistent `speechSynthesis.getVoices()`, and desktop `BatteryManager` spoof (prevents laptop battery % correlation).
- **Full Session & Tab Persistence:** Isolated `user_data` and `TEMP`/`TMP` per profile, automatic open-tab restoration (`tabs.json`), global & tag-scoped Chrome Bookmarks sync, and graceful profile shutdown before VeilBrowser exits.

---

## Architecture

```mermaid
flowchart TB
    subgraph Desktop["VeilBrowser Desktop (Electron 45 + React 19 + Tailwind v4)"]
        UI["Renderer UI\nProfiles · Proxies · Extensions · Tags · Backups"]
        Main["Main Process (Node 24)\nIPC · System Tray · Local HTTP API (127.0.0.1:3456)"]
    end

    subgraph Core["Local Core (src/core & src/db)"]
        DB["SQLite (node:sqlite, WAL)\nAES-256-GCM encrypted proxy credentials"]
        FP["OS-Consistent BrowserForge Fingerprint + Seeded Noise"]
        Geo["GeoIP Preflight & Country Policy (strict_country / follow_ip / pinned)"]
        PM["Process Manager\nIsolated Runners · Tab Persistence · Graceful Stop · Crash Recovery"]
    end

    subgraph Runners["Isolated Profile Processes (1 process = 1 profile)"]
        R1["Chromium (Patchright)\nLocal HTTP/HTTPS/SOCKS5 Tunnel · CDP Client Hints · Stealth · Extensions"]
        R2["Camoufox (Firefox)\nC++ Fingerprint · Pinned Seeds · GeoIP · Persistent user_data"]
    end

    UI <-->|IPC| Main
    Main --> DB
    Main --> FP
    Main --> Geo
    Main --> PM
    PM --> R1
    PM --> R2
```

---

## Quick Start (Windows 10/11)

### Prerequisites
- **Node.js 24+** (uses built-in `node:sqlite` — zero native C++ build tools required)
- **Google Chrome** installed (or run `npx patchright install chromium`)

### Install & Run

```powershell
git clone https://github.com/kevji1337/VeilBrowser.git
cd VeilBrowser
npm install
npm run dev
```

### Build Standalone `VeilBrowser.exe`

```powershell
npm run pack:win
```

Generates a portable Windows build at `dist/VeilBrowser/VeilBrowser.exe` (with embedded icon and metadata). All profile data, SQLite database, extensions, and backups live in `data/` right next to the executable.

### Run Automated Tests & Live Antidetect Audit

```powershell
# Unit & integration tests (DB, crypto, proxy parser, tunnel, ZIP backup, crash recovery)
npm test

# Live runtime adversarial antidetect audit against real Chrome (16/16 checks in MAIN world, CSP Workers & target="_blank")
node scripts/live-audit.js
```

---

## Local HTTP API & Bot SDK

When VeilBrowser is running, a local REST API listens strictly on `http://127.0.0.1:3456`:

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/profiles` | List all profiles |
| `POST` | `/api/profiles` | Create a profile |
| `POST` | `/api/profiles/bulk` | Bulk create up to 200 profiles |
| `POST` | `/api/profiles/:id/start` | Launch profile (returns `cdpPort` for Chromium) |
| `POST` | `/api/profiles/:id/stop` | Gracefully save session & stop profile |
| `POST` | `/api/profiles/:id/run-script` | Run a Node.js task script inside the profile |
| `GET` | `/api/proxies` | List proxy pool |
| `POST` | `/api/proxies/bulk-import` | Bulk import HTTP/HTTPS/SOCKS5 proxies from text |
| `POST` | `/api/proxies/:id/check` | Check proxy latency, exit IP & GeoIP |
| `GET` | `/api/system/health` | Live RAM usage & active profile count |

**Connecting a Patchright/Playwright bot to a Chromium profile (`src/sdk/index.ts`):**

```ts
import { connectChromiumProfile, stopProfile } from './src/sdk';

const { page, disconnect } = await connectChromiumProfile('<PROFILE_ID>');
await page.goto('https://browserleaks.com/webgl');
await disconnect();
await stopProfile('<PROFILE_ID>');
```

---

## Roadmap

- [x] Built-in Cookie Robot for automated account warmup
- [x] Cookie Manager (JSON & Netscape `.txt` import/export)
- [x] Window Synchronizer (Master → Slaves with human jitter + Tile Windows)
- [x] One-click mobile/rotating proxy IP rotation (`change_ip_url`)
- [ ] Pre-built GitHub Releases (`VeilBrowser-win-x64.zip`)
- [ ] MCP (Model Context Protocol) server for driving VeilBrowser profiles from AI agents
- [ ] macOS & Linux packaging support

---

## Contributing

Pull requests, bug reports, and antidetect audit findings are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## License

[MIT](LICENSE)

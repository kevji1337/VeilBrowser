<p align="center">
  <img src="public/avatar.png" width="112" height="112" alt="VeilBrowser Logo" style="border-radius: 24px;" />
</p>

<h1 align="center">VeilBrowser</h1>

<p align="center">
  <strong>Open-source, 100% local antidetect browser profile manager for Windows</strong><br/>
  Dual-engine (<strong>Chromium / Patchright</strong> + <strong>Camoufox / Firefox</strong>) · Built-in HTTP & SOCKS5 Auth Tunnel · Deterministic Fingerprints · Zero Subscriptions · Unlimited Profiles
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white" alt="Electron" />
  <img src="https://img.shields.io/badge/Node.js-24%20(node%3Asqlite)-339933?logo=node.js&logoColor=white" alt="Node 24" />
  <img src="https://img.shields.io/badge/Engines-Chromium%20%2B%20Camoufox-6366f1" alt="Dual Engine" />
  <img src="https://img.shields.io/badge/License-MIT-10b981" alt="MIT License" />
</p>

---

## Why VeilBrowser?

Commercial antidetect browsers (Dolphin Anty, AdsPower, GoLogin) charge monthly subscriptions, cap profile counts, and sync your session data through remote servers. **VeilBrowser** runs 100% locally on your machine with zero limits, a native dark Windows desktop app, and a clean local REST API for automation.

## Key Features

- **Dual Antidetect Engines:**
  - **Chromium (`patchright`)** — native Chrome UX, unpacked `.crx`/folder extensions (MetaMask, Phantom, translators), CDP automation port per profile, deterministic stealth injection (**WebGL GPU Vendor/Renderer**, **seeded Canvas 2D & AudioContext noise**, `hardwareConcurrency`, `deviceMemory`, `screen`, `platform`, `languages`, `webdriver` removal, `Function.prototype.toString` masking, WebRTC UDP leak protection).
  - **Camoufox (Firefox)** — C++-level fingerprint spoofing for aggressive anti-bot systems (Cloudflare, DataDome, Akamai, PerimeterX) with built-in GeoIP & human-like cursor movement.
- **Built-in Local Proxy Tunnel (HTTP / HTTPS / SOCKS5 with Auth):**
  - Spawns a lightweight local HTTP/CONNECT forwarder per running Chromium profile on `127.0.0.1` that handles upstream HTTP and SOCKS5 username/password authentication transparently — **zero Chrome proxy password popups** and full SOCKS5 auth support.
- **Automatic Geo-Consistency & Policies:**
  - Automatically detects proxy exit IP, country, city, coordinates, timezone, and locale.
  - Supports **`strict_country`** (blocks launch if a rotating proxy switches countries), **`follow_ip`**, and **`pinned`** geo modes.
- **Persistent Stable Fingerprints:**
  - Generated once per profile via BrowserForge Bayesian network (`fingerprint-generator`) and stored in SQLite (`node:sqlite`, WAL mode) — never randomized on every restart unless you explicitly click **New Fingerprint**.
- **Power-User Desktop UI:**
  - Bulk profile creation (up to 200 at once with automatic unused proxy assignment).
  - Bulk proxy import from text (`http://user:pass@host:port`, `socks5://...`, `host:port:user:pass`) + live latency/country checker.
  - Extensions manager (`data/extensions/`) with global or per-profile toggles.
  - Custom tags, color-coded account statuses, notes, live RAM & active-window monitor, and Windows system tray integration.
- **ZIP Export / Import & Crash Recovery:**
  - Export any profile (cookies, IndexedDB, localStorage, fingerprint, tags — excluding heavy caches) to a portable `.zip` archive.
  - Automatic `reconcile` cleans up dead PIDs and stale `parent.lock` / `SingletonLock` files after unexpected shutdowns.
- **Local HTTP API & Automation SDK:**
  - Built-in REST API on `http://127.0.0.1:3456` + TypeScript SDK (`src/sdk/index.ts`) for connecting Playwright/Patchright bots directly to persistent profiles.

---

## Architecture

```mermaid
flowchart TB
    subgraph Desktop["VeilBrowser Desktop (Electron + React + Tailwind v4)"]
        UI["Renderer UI\nProfiles · Proxies · Extensions · Tags · Backups"]
        Main["Main Process (Node 24)\nIPC · System Tray · Local HTTP API (127.0.0.1:3456)"]
    end

    subgraph Core["Local Core (src/core & src/db)"]
        DB["SQLite (node:sqlite, WAL)\nAES-256-GCM encrypted proxy credentials"]
        FP["BrowserForge Fingerprint + Seeded Noise"]
        Geo["GeoIP Preflight & Country Policy"]
        PM["Process Manager\nDetached Runners · Graceful Stop · Crash Recovery"]
    end

    subgraph Runners["Isolated Profile Processes (1 process = 1 profile)"]
        R1["Chromium (Patchright)\nLocal HTTP/SOCKS5 Tunnel · Stealth InitScript · Extensions · CDP"]
        R2["Camoufox (Firefox)\nC++ Fingerprint · GeoIP · Persistent user_data_dir"]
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
- **Node.js 24+** (uses built-in `node:sqlite` — no native C++ build tools required)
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

The portable Windows build is generated in `dist/VeilBrowser/VeilBrowser.exe`. All profile data, SQLite database, extensions, and backups are stored in `data/` right next to the executable.

### Run Automated Tests

```powershell
npm test
```

---

## Local HTTP API (for Bots & Scripts)

When VeilBrowser is running, a local REST API is available on `http://127.0.0.1:3456`:

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/profiles` | List all profiles |
| `POST` | `/api/profiles` | Create a profile |
| `POST` | `/api/profiles/bulk` | Bulk create profiles |
| `POST` | `/api/profiles/:id/start` | Launch profile (returns `cdpPort` for Chromium) |
| `POST` | `/api/profiles/:id/stop` | Gracefully stop profile |
| `POST` | `/api/profiles/:id/run-script` | Run a Node.js automation script inside the profile |
| `GET` | `/api/proxies` | List proxy pool |
| `POST` | `/api/proxies/bulk-import` | Bulk import proxies from text |
| `POST` | `/api/proxies/:id/check` | Check proxy latency & exit GeoIP |
| `GET` | `/api/system/health` | RAM usage & active profile count |

---

## License

[MIT](LICENSE)

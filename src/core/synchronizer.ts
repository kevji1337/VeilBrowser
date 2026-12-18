import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import { ProfilesRepo } from '../db/repositories/profiles.repo';

const execFileAsync = promisify(execFile);

export interface SyncConfig {
  masterProfileId: string;
  slaveProfileIds: string[];
  minDelayMs?: number;
  maxDelayMs?: number;
  pixelJitter?: number;
  syncNavigation?: boolean;
}

export interface SyncStatus {
  active: boolean;
  masterProfileId: string | null;
  slaveProfileIds: string[];
  eventsRelayed: number;
}

interface CdpClient {
  ws: WebSocket;
  send: (method: string, params?: Record<string, unknown>) => Promise<any>;
  onEvent: (handler: (method: string, params: any) => void) => void;
  close: () => void;
}

async function connectPageCdp(cdpPort: number): Promise<CdpClient> {
  const listRes = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
  const targets = (await listRes.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
  const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!pageTarget?.webSocketDebuggerUrl) {
    throw new Error(`Нет активной вкладки на CDP порту ${cdpPort}`);
  }

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
  const eventHandlers: Array<(method: string, params: any) => void> = [];

  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', (e) => reject(e), { once: true });
  });

  ws.addEventListener('message', (ev) => {
    try {
      const d = JSON.parse(String(ev.data));
      if (typeof d.id === 'number' && pending.has(d.id)) {
        const p = pending.get(d.id)!;
        pending.delete(d.id);
        if (d.error) p.reject(new Error(d.error.message || 'CDP error'));
        else p.resolve(d.result);
      } else if (d.method) {
        for (const h of eventHandlers) h(d.method, d.params);
      }
    } catch {}
  });

  const send = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<any>((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) return reject(new Error('CDP closed'));
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  return {
    ws,
    send,
    onEvent: (h) => eventHandlers.push(h),
    close: () => {
      try {
        ws.close();
      } catch {}
    },
  };
}

const MASTER_CAPTURE_SCRIPT = `(() => {
  if (window.__veilSyncAttached) return;
  window.__veilSyncAttached = true;

  const emit = (payload) => {
    try {
      if (typeof window.__veilSyncEmit === 'function') {
        window.__veilSyncEmit(JSON.stringify(payload));
      }
    } catch {}
  };

  window.addEventListener('mousedown', (e) => {
    if (!e.isTrusted) return;
    emit({
      type: 'click',
      xr: window.innerWidth ? e.clientX / window.innerWidth : 0,
      yr: window.innerHeight ? e.clientY / window.innerHeight : 0,
      button: e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left',
    });
  }, true);

  let wheelTimer = null;
  let accDx = 0;
  let accDy = 0;
  let lastX = 0.5;
  let lastY = 0.5;
  window.addEventListener('wheel', (e) => {
    if (!e.isTrusted) return;
    accDx += e.deltaX;
    accDy += e.deltaY;
    lastX = window.innerWidth ? e.clientX / window.innerWidth : 0.5;
    lastY = window.innerHeight ? e.clientY / window.innerHeight : 0.5;
    if (!wheelTimer) {
      wheelTimer = setTimeout(() => {
        emit({ type: 'wheel', xr: lastX, yr: lastY, dx: accDx, dy: accDy });
        accDx = 0; accDy = 0; wheelTimer = null;
      }, 45);
    }
  }, { capture: true, passive: true });

  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      emit({ type: 'text', text: e.key });
    } else if (['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      emit({ type: 'key', key: e.key, code: e.code });
    }
  }, true);
})();`;

function randBetween(min: number, max: number): number {
  if (max <= min) return min;
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export class SynchronizerService {
  private masterClient: CdpClient | null = null;
  private slaveClients: CdpClient[] = [];
  private status: SyncStatus = {
    active: false,
    masterProfileId: null,
    slaveProfileIds: [],
    eventsRelayed: 0,
  };

  getStatus(): SyncStatus {
    return { ...this.status };
  }

  stop(): SyncStatus {
    this.masterClient?.close();
    this.masterClient = null;
    for (const s of this.slaveClients) s.close();
    this.slaveClients = [];
    this.status = {
      active: false,
      masterProfileId: null,
      slaveProfileIds: [],
      eventsRelayed: 0,
    };
    return this.getStatus();
  }

  async start(db: DatabaseSync, config: SyncConfig): Promise<SyncStatus> {
    this.stop();

    const repo = new ProfilesRepo(db);
    const master = repo.getById(config.masterProfileId);
    if (!master?.activeRun?.cdpPort) {
      throw new Error('Главный профиль должен быть запущен (Chromium)');
    }

    const slaveProfiles = config.slaveProfileIds
      .filter((id) => id !== config.masterProfileId)
      .map((id) => repo.getById(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p?.activeRun?.cdpPort));

    if (slaveProfiles.length === 0) {
      throw new Error('Выбери хотя бы один запущенный ведомый Chromium-профиль');
    }

    const minDelay = Math.max(0, Number(config.minDelayMs ?? 20));
    const maxDelay = Math.max(minDelay, Number(config.maxDelayMs ?? 120));
    const jitter = Math.max(0, Math.min(10, Number(config.pixelJitter ?? 2)));
    const syncNav = config.syncNavigation !== false;

    const masterClient = await connectPageCdp(master.activeRun.cdpPort);
    const slaveClients: CdpClient[] = [];
    for (const sp of slaveProfiles) {
      try {
        slaveClients.push(await connectPageCdp(sp.activeRun!.cdpPort!));
      } catch {
        // skip unreachable slave
      }
    }
    if (slaveClients.length === 0) {
      masterClient.close();
      throw new Error('Не удалось подключиться ни к одному ведомому окну');
    }

    await masterClient.send('Page.enable');
    await masterClient.send('Runtime.enable');
    await masterClient.send('Runtime.addBinding', { name: '__veilSyncEmit' });
    await masterClient.send('Page.addScriptToEvaluateOnNewDocument', {
      source: MASTER_CAPTURE_SCRIPT,
    });
    await masterClient.send('Runtime.evaluate', { expression: MASTER_CAPTURE_SCRIPT });

    const relayToSlaves = (fn: (slave: CdpClient) => Promise<void>) => {
      this.status.eventsRelayed++;
      for (const slave of this.slaveClients) {
        const delay = randBetween(minDelay, maxDelay);
        setTimeout(() => {
          fn(slave).catch(() => {});
        }, delay);
      }
    };

    masterClient.onEvent((method, params) => {
      if (method === 'Page.frameNavigated' && syncNav && !params?.frame?.parentId) {
        const url = params?.frame?.url;
        if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
          relayToSlaves(async (slave) => {
            await slave.send('Page.navigate', { url });
          });
        }
        return;
      }

      if (method === 'Runtime.bindingCalled' && params?.name === '__veilSyncEmit') {
        let ev: any;
        try {
          ev = JSON.parse(params.payload);
        } catch {
          return;
        }

        if (ev.type === 'click') {
          relayToSlaves(async (slave) => {
            const metrics = await slave.send('Page.getLayoutMetrics');
            const vw = metrics?.cssLayoutViewport?.clientWidth || 1280;
            const vh = metrics?.cssLayoutViewport?.clientHeight || 800;
            const jx = randBetween(-jitter, jitter);
            const jy = randBetween(-jitter, jitter);
            const x = Math.max(1, Math.round(ev.xr * vw + jx));
            const y = Math.max(1, Math.round(ev.yr * vh + jy));
            await slave.send('Input.dispatchMouseEvent', {
              type: 'mousePressed',
              x,
              y,
              button: ev.button || 'left',
              clickCount: 1,
            });
            await slave.send('Input.dispatchMouseEvent', {
              type: 'mouseReleased',
              x,
              y,
              button: ev.button || 'left',
              clickCount: 1,
            });
          });
        } else if (ev.type === 'wheel') {
          relayToSlaves(async (slave) => {
            const metrics = await slave.send('Page.getLayoutMetrics');
            const vw = metrics?.cssLayoutViewport?.clientWidth || 1280;
            const vh = metrics?.cssLayoutViewport?.clientHeight || 800;
            await slave.send('Input.dispatchMouseEvent', {
              type: 'mouseWheel',
              x: Math.round((ev.xr || 0.5) * vw),
              y: Math.round((ev.yr || 0.5) * vh),
              deltaX: ev.dx || 0,
              deltaY: ev.dy || 0,
            });
          });
        } else if (ev.type === 'text' && ev.text) {
          relayToSlaves(async (slave) => {
            await slave.send('Input.insertText', { text: ev.text });
          });
        } else if (ev.type === 'key' && ev.key) {
          relayToSlaves(async (slave) => {
            await slave.send('Input.dispatchKeyEvent', {
              type: 'keyDown',
              key: ev.key,
              code: ev.code || ev.key,
            });
            await slave.send('Input.dispatchKeyEvent', {
              type: 'keyUp',
              key: ev.key,
              code: ev.code || ev.key,
            });
          });
        }
      }
    });

    this.masterClient = masterClient;
    this.slaveClients = slaveClients;
    this.status = {
      active: true,
      masterProfileId: master.id,
      slaveProfileIds: slaveProfiles.map((p) => p.id),
      eventsRelayed: 0,
    };

    return this.getStatus();
  }

  /**
   * Tiles all visible Chrome/Chromium windows cleanly in a grid across the primary Windows monitor.
   */
  async tileBrowserWindows(): Promise<{ tiled: number }> {
    if (process.platform !== 'win32') return { tiled: 0 };
    const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class VeilWinTile {
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$wins = @(Get-Process -Name chrome,chromium,firefox -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -ExpandProperty MainWindowHandle)
$n = $wins.Count
if ($n -eq 0) { Write-Output 0; exit 0 }
$cols = [Math]::Ceiling([Math]::Sqrt($n))
$rows = [Math]::Ceiling($n / $cols)
$w = [Math]::Floor($wa.Width / $cols)
$h = [Math]::Floor($wa.Height / $rows)
for ($i = 0; $i -lt $n; $i++) {
  $col = $i % $cols
  $row = [Math]::Floor($i / $cols)
  [VeilWinTile]::ShowWindow($wins[$i], 9) | Out-Null
  [VeilWinTile]::MoveWindow($wins[$i], $wa.X + ($col * $w), $wa.Y + ($row * $h), $w, $h, $true) | Out-Null
}
Write-Output $n
`;
    try {
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', ps], {
        timeout: 8000,
      });
      return { tiled: Number(stdout.trim()) || 0 };
    } catch {
      return { tiled: 0 };
    }
  }
}

import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import { getConfig } from '../core/config';
import { closeDb, getDb } from '../db/database';
import { ProfilesRepo } from '../db/repositories/profiles.repo';
import { ProxiesRepo } from '../db/repositories/proxies.repo';
import { MetaRepo } from '../db/repositories/meta.repo';
import { ProcessManager } from '../core/process-manager';
import { scanExtensions, setExtensionEnabledForAll } from '../core/extensions';
import { generateStableFingerprint, summarizeFingerprint } from '../core/fingerprint';
import { backupDatabase, exportProfileToZip, importProfileFromZip } from '../core/backup';
import {
  exportCookiesOverCdp,
  importCookiesOverCdp,
  parseCookiesText,
  readCookiesSnapshot,
  savePendingCookies,
} from '../core/cookies';
import { getCookieRobotStatus, startCookieRobot } from '../core/cookie-robot';
import { BookmarksRepo } from '../core/bookmarks';
import { SynchronizerService } from '../core/synchronizer';
import { startLocalApiServer } from '../api/http-server';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let apiServer: http.Server | null = null;
let processManager: ProcessManager | null = null;
let isShuttingDown = false;

// 16x16 indigo square PNG icon (base64) for Windows system tray so no external icon file is required
const TRAY_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAQklEQVR42mNgGMbgPxL+TwyG6sGngZGBgWEU0BqM4qENqG7Ag4GBgYGBgZGBgYERk2FkYGBgZGBgYGSgIQAAAQ4C7hB5V48AAAAASUVORK5CYII=';

function loadAppIcon(forTray = false): Electron.NativeImage {
  const appPath = app.getAppPath();
  const files = forTray
    ? ['tray-icon.png', 'avatar-256.png', 'avatar.ico', 'avatar.png']
    : ['avatar-256.png', 'avatar.ico', 'avatar.png'];
  const dirs = [
    path.join(appPath, 'public'),
    path.join(appPath, 'out', 'renderer'),
    path.join(__dirname, '../../public'),
    path.join(__dirname, '../renderer'),
    path.resolve(process.cwd(), 'public'),
  ];
  for (const dir of dirs) {
    for (const file of files) {
      const p = path.join(dir, file);
      if (fs.existsSync(p)) {
        const img = nativeImage.createFromPath(p);
        if (!img.isEmpty()) return img;
      }
    }
  }
  return nativeImage.createFromDataURL(TRAY_ICON_DATA_URL);
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    title: 'VeilBrowser — Antidetect Profile Manager',
    icon: loadAppIcon(true),
    backgroundColor: '#09090b',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    const devUrl = process.env.ELECTRON_RENDERER_URL.replace('://localhost:', '://127.0.0.1:');
    mainWindow.loadURL(devUrl).catch(() => {
      setTimeout(() => mainWindow?.loadURL(devUrl).catch(() => {}), 500);
    });
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function setupTray(pm: ProcessManager): void {
  const icon = loadAppIcon(true);
  tray = new Tray(icon);
  tray.setToolTip('VeilBrowser — Антидетект-профили');

  const menu = Menu.buildFromTemplate([
    {
      label: 'Открыть VeilBrowser',
      click: () => {
        if (!mainWindow) createWindow();
        mainWindow?.show();
        mainWindow?.focus();
      },
    },
    {
      label: 'Остановить все профили',
      click: () => {
        pm.stopAll().catch(() => {});
      },
    },
    { type: 'separator' },
    {
      label: 'Выход (закрыть все профили)',
      click: () => {
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
  tray.on('double-click', () => {
    if (!mainWindow) createWindow();
    mainWindow?.show();
    mainWindow?.focus();
  });
}

function registerIpcHandlers(pm: ProcessManager): void {
  const db = getDb();
  const cfg = getConfig();
  const profilesRepo = new ProfilesRepo(db);
  const proxiesRepo = new ProxiesRepo(db);
  const metaRepo = new MetaRepo(db);
  const bookmarksRepo = new BookmarksRepo(db);
  const synchronizer = new SynchronizerService();

  // System
  ipcMain.handle('system:health', () => pm.getSystemHealth());
  ipcMain.handle('system:reconcile', () => pm.reconcile());
  ipcMain.handle('system:openFolder', (_e, folder: 'data' | 'extensions' | 'backups' | 'logs') => {
    const map = {
      data: cfg.dataDir,
      extensions: cfg.extensionsDir,
      backups: cfg.backupsDir,
      logs: cfg.logsDir,
    };
    return shell.openPath(map[folder]);
  });
  ipcMain.handle('system:backupDb', () => backupDatabase(db));

  // Profiles
  ipcMain.handle('profiles:list', () => profilesRepo.list());
  ipcMain.handle('profiles:create', (_e, input) => profilesRepo.create(input));
  ipcMain.handle('profiles:bulkCreate', (_e, input) => profilesRepo.bulkCreate(input));
  ipcMain.handle('profiles:update', (_e, id, input) => profilesRepo.update(id, input));
  ipcMain.handle('profiles:clone', (_e, id) => profilesRepo.clone(id));
  ipcMain.handle('profiles:delete', (_e, id) => profilesRepo.delete(id));
  ipcMain.handle('profiles:start', (_e, id, opts) => pm.startProfile(id, opts));
  ipcMain.handle('profiles:stop', (_e, id) => pm.stopProfile(id));
  ipcMain.handle('profiles:stopAll', () => pm.stopAll());
  ipcMain.handle('profiles:logs', (_e, id) => pm.readProfileLog(id));
  ipcMain.handle('profiles:previewFingerprint', (_e, engine, os) => {
    const fp = generateStableFingerprint(engine, os);
    return {
      fingerprintJson: JSON.stringify(fp),
      summary: summarizeFingerprint(fp),
    };
  });

  ipcMain.handle('profiles:exportZip', async (_e, id) => {
    const profile = profilesRepo.getById(id);
    if (!profile) throw new Error('Профиль не найден');
    const safeName = profile.name.replace(/[^a-zA-Z0-9а-яА-Я_-]+/g, '_');
    const res = await dialog.showSaveDialog({
      title: 'Экспорт профиля в ZIP',
      defaultPath: path.join(cfg.backupsDir, `${safeName}.zip`),
      filters: [{ name: 'ZIP архив', extensions: ['zip'] }],
    });
    if (res.canceled || !res.filePath) return null;
    return exportProfileToZip(db, id, res.filePath);
  });

  ipcMain.handle('profiles:importZip', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Импорт профиля из ZIP',
      defaultPath: cfg.backupsDir,
      properties: ['openFile'],
      filters: [{ name: 'ZIP архив', extensions: ['zip'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return importProfileFromZip(db, res.filePaths[0]);
  });

  ipcMain.handle('profiles:importCookies', async (_e, id: string, rawText: string) => {
    const profile = profilesRepo.getById(id);
    if (!profile) throw new Error('Профиль не найден');
    const { cookies, format } = parseCookiesText(rawText);
    if (cookies.length === 0) {
      throw new Error('Не удалось распознать cookies (поддерживается JSON и Netscape .txt)');
    }
    if (profile.activeRun?.cdpPort) {
      await importCookiesOverCdp(profile.activeRun.cdpPort, cookies);
      return { count: cookies.length, format, appliedLive: true };
    }
    savePendingCookies(cfg.profilesDir, id, cookies);
    return { count: cookies.length, format, appliedLive: false };
  });

  ipcMain.handle('profiles:exportCookies', async (_e, id: string) => {
    const profile = profilesRepo.getById(id);
    if (!profile) throw new Error('Профиль не найден');
    if (profile.activeRun?.cdpPort) {
      try {
        return await exportCookiesOverCdp(profile.activeRun.cdpPort);
      } catch {
        // fallback to snapshot
      }
    }
    return readCookiesSnapshot(cfg.profilesDir, id);
  });

  // Proxies
  ipcMain.handle('proxies:list', () => proxiesRepo.list());
  ipcMain.handle('proxies:create', (_e, input) => {
    const created = proxiesRepo.create(input);
    proxiesRepo.check(created.id).catch(() => {});
    return created;
  });
  ipcMain.handle('proxies:bulkImport', (_e, text, protocol, rotationMode) => {
    const res = proxiesRepo.bulkImport(text, protocol, rotationMode);
    if (res.created.length > 0) {
      proxiesRepo
        .checkMany(
          res.created.map((p) => p.id),
          5
        )
        .catch(() => {});
    }
    return res;
  });
  ipcMain.handle('proxies:delete', (_e, id) => proxiesRepo.delete(id));
  ipcMain.handle('proxies:check', (_e, id) => proxiesRepo.check(id));
  ipcMain.handle('proxies:checkAll', () => proxiesRepo.checkAll(5));
  ipcMain.handle('proxies:updateChangeIpUrl', (_e, id, url) =>
    proxiesRepo.updateChangeIpUrl(id, url)
  );
  ipcMain.handle('proxies:rotateIp', (_e, id) => proxiesRepo.rotateIp(id));

  // Cookie Robot
  ipcMain.handle('robot:start', (_e, input) => startCookieRobot(pm, input));
  ipcMain.handle('robot:status', () => getCookieRobotStatus());

  // Bookmarks
  ipcMain.handle('bookmarks:list', () => bookmarksRepo.list());
  ipcMain.handle('bookmarks:create', (_e, title, url, tagId) =>
    bookmarksRepo.create(title, url, tagId)
  );
  ipcMain.handle('bookmarks:delete', (_e, id) => bookmarksRepo.delete(id));

  // Synchronizer
  ipcMain.handle('sync:start', (_e, cfgSync) => synchronizer.start(db, cfgSync));
  ipcMain.handle('sync:stop', () => synchronizer.stop());
  ipcMain.handle('sync:status', () => synchronizer.getStatus());
  ipcMain.handle('sync:tile', () => synchronizer.tileBrowserWindows());

  // Extensions
  ipcMain.handle('extensions:list', () => scanExtensions(db));
  ipcMain.handle('extensions:setEnabledForAll', (_e, id, enabled) => {
    setExtensionEnabledForAll(db, id, enabled);
    return scanExtensions(db);
  });

  // Tags & Statuses
  ipcMain.handle('tags:list', () => metaRepo.listTags());
  ipcMain.handle('tags:create', (_e, name, color) => metaRepo.createTag(name, color));
  ipcMain.handle('tags:delete', (_e, id) => metaRepo.deleteTag(id));

  ipcMain.handle('statuses:list', () => metaRepo.listStatuses());
  ipcMain.handle('statuses:create', (_e, name, color) => metaRepo.createStatus(name, color));
  ipcMain.handle('statuses:delete', (_e, id) => metaRepo.deleteStatus(id));
}

app.whenReady().then(async () => {
  if (app.isPackaged && !process.env.ANTY_ROOT_DIR) {
    process.env.ANTY_ROOT_DIR =
      process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(app.getPath('exe'));
  }
  const cfg = getConfig();
  const db = getDb();
  const pm = new ProcessManager(db);
  processManager = pm;

  await pm.reconcile();
  registerIpcHandlers(pm);
  setupTray(pm);
  createWindow();

  // Auto-test all proxies on manager startup in background (non-blocking)
  const startupProxiesRepo = new ProxiesRepo(db);
  startupProxiesRepo.checkAll(5).catch(() => {});

  try {
    apiServer = await startLocalApiServer(db, pm, cfg.apiPort);
  } catch (err) {
    console.error('[api] Failed to start local API server:', err);
  }
});

app.on('before-quit', (e) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  e.preventDefault();

  (async () => {
    try {
      if (processManager) {
        // Gracefully save cookies/IndexedDB and close every running profile first
        await processManager.stopAll();
      }
    } catch {
      // ignore shutdown errors
    } finally {
      tray?.destroy();
      tray = null;
      apiServer?.close();
      closeDb();
      app.exit(0);
    }
  })();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

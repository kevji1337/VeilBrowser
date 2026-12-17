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
import { startLocalApiServer } from '../api/http-server';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let apiServer: http.Server | null = null;
let isQuitting = false;

// 16x16 indigo square PNG icon (base64) for Windows system tray so no external icon file is required
const TRAY_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAQklEQVR42mNgGMbgPxL+TwyG6sGngZGBgWEU0BqM4qENqG7Ag4GBgYGBgZGBgYERk2FkYGBgZGBgYGSgIQAAAQ4C7hB5V48AAAAASUVORK5CYII=';

function loadAppIcon(): Electron.NativeImage {
  const candidates = [
    path.join(__dirname, '../../public/avatar.png'),
    path.join(__dirname, '../renderer/avatar.png'),
    path.resolve(process.cwd(), 'public', 'avatar.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img;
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
    icon: loadAppIcon(),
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

  mainWindow.on('close', (e) => {
    if (!isQuitting && tray) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });
}

function setupTray(pm: ProcessManager): void {
  const icon = loadAppIcon().resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('VeilBrowser — Антидетект-профили');

  const menu = Menu.buildFromTemplate([
    {
      label: 'Открыть VeilBrowser',
      click: () => {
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
      label: 'Выход',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
  tray.on('double-click', () => {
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

  // Proxies
  ipcMain.handle('proxies:list', () => proxiesRepo.list());
  ipcMain.handle('proxies:create', (_e, input) => proxiesRepo.create(input));
  ipcMain.handle('proxies:bulkImport', (_e, text, protocol, rotationMode) =>
    proxiesRepo.bulkImport(text, protocol, rotationMode)
  );
  ipcMain.handle('proxies:delete', (_e, id) => proxiesRepo.delete(id));
  ipcMain.handle('proxies:check', (_e, id) => proxiesRepo.check(id));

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

  await pm.reconcile();
  registerIpcHandlers(pm);
  setupTray(pm);
  createWindow();

  try {
    apiServer = await startLocalApiServer(db, pm, cfg.apiPort);
  } catch (err) {
    console.error('[api] Failed to start local API server:', err);
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  apiServer?.close();
  closeDb();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) {
    app.quit();
  }
});

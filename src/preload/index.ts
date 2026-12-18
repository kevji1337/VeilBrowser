import { contextBridge, ipcRenderer } from 'electron';
import type {
  AccountStatus,
  BookmarkRecord,
  BrowserEngine,
  BulkCreateProfilesInput,
  CreateProfileInput,
  CreateProxyInput,
  ExtensionRecord,
  FingerprintSummary,
  OsType,
  ProfileRecord,
  ProxyProtocol,
  ProxyRecord,
  ProxyRotationMode,
  SystemHealth,
  Tag,
  UpdateProfileInput,
} from '../shared/types';

export const antyApi = {
  system: {
    health: (): Promise<SystemHealth> => ipcRenderer.invoke('system:health'),
    reconcile: (): Promise<{ recovered: number }> => ipcRenderer.invoke('system:reconcile'),
    openFolder: (folder: 'data' | 'extensions' | 'backups' | 'logs'): Promise<string> =>
      ipcRenderer.invoke('system:openFolder', folder),
    backupDb: (): Promise<string> => ipcRenderer.invoke('system:backupDb'),
  },
  profiles: {
    list: (): Promise<ProfileRecord[]> => ipcRenderer.invoke('profiles:list'),
    create: (input: CreateProfileInput): Promise<ProfileRecord> =>
      ipcRenderer.invoke('profiles:create', input),
    bulkCreate: (input: BulkCreateProfilesInput): Promise<ProfileRecord[]> =>
      ipcRenderer.invoke('profiles:bulkCreate', input),
    update: (id: string, input: UpdateProfileInput): Promise<ProfileRecord> =>
      ipcRenderer.invoke('profiles:update', id, input),
    clone: (id: string): Promise<ProfileRecord> => ipcRenderer.invoke('profiles:clone', id),
    delete: (id: string): Promise<void> => ipcRenderer.invoke('profiles:delete', id),
    start: (id: string, opts?: { headless?: boolean }): Promise<{ runId: string }> =>
      ipcRenderer.invoke('profiles:start', id, opts),
    stop: (id: string): Promise<void> => ipcRenderer.invoke('profiles:stop', id),
    stopAll: (): Promise<void> => ipcRenderer.invoke('profiles:stopAll'),
    logs: (id: string): Promise<string> => ipcRenderer.invoke('profiles:logs', id),
    previewFingerprint: (
      engine: BrowserEngine,
      os: OsType
    ): Promise<{ fingerprintJson: string; summary: FingerprintSummary }> =>
      ipcRenderer.invoke('profiles:previewFingerprint', engine, os),
    exportZip: (id: string): Promise<string | null> => ipcRenderer.invoke('profiles:exportZip', id),
    importZip: (): Promise<{ id: string; name: string } | null> =>
      ipcRenderer.invoke('profiles:importZip'),
    importCookies: (
      id: string,
      rawText: string
    ): Promise<{ count: number; format: 'json' | 'netscape'; appliedLive: boolean }> =>
      ipcRenderer.invoke('profiles:importCookies', id, rawText),
    exportCookies: (id: string): Promise<any[]> => ipcRenderer.invoke('profiles:exportCookies', id),
  },
  proxies: {
    list: (): Promise<ProxyRecord[]> => ipcRenderer.invoke('proxies:list'),
    create: (input: CreateProxyInput): Promise<ProxyRecord> =>
      ipcRenderer.invoke('proxies:create', input),
    bulkImport: (
      text: string,
      protocol: ProxyProtocol,
      rotationMode: ProxyRotationMode
    ): Promise<{ created: ProxyRecord[]; failedLines: string[] }> =>
      ipcRenderer.invoke('proxies:bulkImport', text, protocol, rotationMode),
    delete: (id: string): Promise<void> => ipcRenderer.invoke('proxies:delete', id),
    check: (id: string): Promise<ProxyRecord> => ipcRenderer.invoke('proxies:check', id),
    checkAll: (): Promise<ProxyRecord[]> => ipcRenderer.invoke('proxies:checkAll'),
    updateChangeIpUrl: (id: string, url: string | null): Promise<ProxyRecord> =>
      ipcRenderer.invoke('proxies:updateChangeIpUrl', id, url),
    rotateIp: (id: string): Promise<ProxyRecord> => ipcRenderer.invoke('proxies:rotateIp', id),
  },
  robot: {
    start: (input: {
      profileIds: string[];
      urls: string[];
      headless?: boolean;
      minDwellSec?: number;
      maxDwellSec?: number;
      shuffle?: boolean;
      concurrency?: number;
    }): Promise<any> => ipcRenderer.invoke('robot:start', input),
    status: (): Promise<any> => ipcRenderer.invoke('robot:status'),
  },
  bookmarks: {
    list: (): Promise<BookmarkRecord[]> => ipcRenderer.invoke('bookmarks:list'),
    create: (title: string, url: string, tagId: number | null): Promise<BookmarkRecord> =>
      ipcRenderer.invoke('bookmarks:create', title, url, tagId),
    delete: (id: number): Promise<void> => ipcRenderer.invoke('bookmarks:delete', id),
  },
  sync: {
    start: (cfg: {
      masterProfileId: string;
      slaveProfileIds: string[];
      minDelayMs?: number;
      maxDelayMs?: number;
      pixelJitter?: number;
      syncNavigation?: boolean;
    }): Promise<any> => ipcRenderer.invoke('sync:start', cfg),
    stop: (): Promise<any> => ipcRenderer.invoke('sync:stop'),
    status: (): Promise<any> => ipcRenderer.invoke('sync:status'),
    tile: (): Promise<{ tiled: number }> => ipcRenderer.invoke('sync:tile'),
  },
  extensions: {
    list: (): Promise<ExtensionRecord[]> => ipcRenderer.invoke('extensions:list'),
    setEnabledForAll: (id: string, enabled: boolean): Promise<ExtensionRecord[]> =>
      ipcRenderer.invoke('extensions:setEnabledForAll', id, enabled),
  },
  tags: {
    list: (): Promise<Tag[]> => ipcRenderer.invoke('tags:list'),
    create: (name: string, color: string): Promise<Tag> =>
      ipcRenderer.invoke('tags:create', name, color),
    delete: (id: number): Promise<void> => ipcRenderer.invoke('tags:delete', id),
  },
  statuses: {
    list: (): Promise<AccountStatus[]> => ipcRenderer.invoke('statuses:list'),
    create: (name: string, color: string): Promise<AccountStatus> =>
      ipcRenderer.invoke('statuses:create', name, color),
    delete: (id: number): Promise<void> => ipcRenderer.invoke('statuses:delete', id),
  },
};

contextBridge.exposeInMainWorld('antyApi', antyApi);

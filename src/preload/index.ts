import { contextBridge, ipcRenderer } from 'electron';
import type {
  AccountStatus,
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

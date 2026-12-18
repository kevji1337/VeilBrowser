export type BrowserEngine = 'chromium' | 'camoufox';
export type OsType = 'windows' | 'macos' | 'linux';
export type ProfileRunStatus = 'idle' | 'starting' | 'running' | 'stopping' | 'error';
export type ProxyProtocol = 'http' | 'https' | 'socks5';
export type ProxyRotationMode = 'sticky' | 'rotating';
export type ProxyHealthStatus = 'unchecked' | 'ok' | 'dead';
export type GeoPolicy = 'strict_country' | 'follow_ip' | 'pinned';
export type RunMode = 'manual' | 'script' | 'ws';

export interface GeoInfo {
  ip: string;
  country: string;
  region?: string;
  city?: string;
  lat?: number;
  lon?: number;
  timezone: string;
  locale: string;
  resolvedAt: number;
}

export interface AccountStatus {
  id: number;
  name: string;
  color: string;
  sortOrder: number;
}

export interface Tag {
  id: number;
  name: string;
  color: string;
}

export interface BookmarkRecord {
  id: number;
  title: string;
  url: string;
  tagId: number | null;
  createdAt: number;
}

export interface ProxyRecord {
  id: string;
  name: string;
  protocol: ProxyProtocol;
  host: string;
  port: number;
  username: string | null;
  password?: string | null;
  hasPassword: boolean;
  rotationMode: ProxyRotationMode;
  expectedCountry: string | null;
  changeIpUrl: string | null;
  status: ProxyHealthStatus;
  lastExitIp: string | null;
  lastCountry: string | null;
  lastCity: string | null;
  latencyMs: number | null;
  lastCheckedAt: number | null;
  profileCount?: number;
  createdAt: number;
  updatedAt: number;
}

export interface ExtensionRecord {
  id: string;
  folderName: string;
  name: string;
  version: string;
  description: string;
  enabledForAll: boolean;
  path: string;
}

export interface ProfileLaunchOpts {
  window?: [number, number];
  humanize?: boolean;
  startUrl?: string;
  firefoxUserPrefs?: Record<string, unknown>;
}

export interface FingerprintSummary {
  userAgent: string;
  screen: string;
  platform: string;
  cpu: number;
  ram: number;
  languages: string;
  gpuVendor: string;
  gpuRenderer: string;
  noiseSeed: number;
}

export interface ProfileRecord {
  id: string;
  name: string;
  engine: BrowserEngine;
  os: OsType;
  runStatus: ProfileRunStatus;
  accountStatusId: number | null;
  accountStatus?: AccountStatus | null;
  notes: string;
  proxyId: string | null;
  proxy?: ProxyRecord | null;
  geoPolicy: GeoPolicy;
  geo: GeoInfo | null;
  geoCountry: string | null;
  fingerprintSummary: FingerprintSummary;
  launchOpts: ProfileLaunchOpts;
  dataDirRel: string;
  tags: Tag[];
  extensionIds: string[];
  activeRun?: ProfileRunRecord | null;
  createdAt: number;
  updatedAt: number;
  lastStartedAt: number | null;
}

export interface ProfileRunRecord {
  runId: string;
  profileId: string;
  mode: RunMode;
  headless: boolean;
  runnerPid: number | null;
  browserPid: number | null;
  controlPort: number | null;
  cdpPort: number | null;
  wsEndpoint: string | null;
  exitIp: string | null;
  status: 'starting' | 'running' | 'stopped' | 'crashed';
  errorMessage: string | null;
  startedAt: number;
  endedAt: number | null;
}

export interface CreateProfileInput {
  name: string;
  engine?: BrowserEngine;
  os?: OsType;
  accountStatusId?: number | null;
  notes?: string;
  proxyId?: string | null;
  geoPolicy?: GeoPolicy;
  tagIds?: number[];
  extensionIds?: string[];
  launchOpts?: ProfileLaunchOpts;
  fingerprintJson?: string;
}

export interface UpdateProfileInput {
  name?: string;
  engine?: BrowserEngine;
  os?: OsType;
  accountStatusId?: number | null;
  notes?: string;
  proxyId?: string | null;
  geoPolicy?: GeoPolicy;
  tagIds?: number[];
  extensionIds?: string[];
  launchOpts?: ProfileLaunchOpts;
  fingerprintJson?: string;
}

export interface BulkCreateProfilesInput {
  prefix: string;
  count: number;
  startIndex?: number;
  engine: BrowserEngine;
  os: OsType;
  accountStatusId?: number | null;
  geoPolicy?: GeoPolicy;
  tagIds?: number[];
  extensionIds?: string[];
  assignUnusedProxies?: boolean;
}

export interface CreateProxyInput {
  name?: string;
  protocol: ProxyProtocol;
  host: string;
  port: number;
  username?: string | null;
  password?: string | null;
  rotationMode?: ProxyRotationMode;
  expectedCountry?: string | null;
  changeIpUrl?: string | null;
}

export interface SystemHealth {
  totalRamGb: number;
  freeRamGb: number;
  runningProfiles: number;
  maxConcurrent: number;
  totalProfiles: number;
  totalProxies: number;
  apiPort: number;
  dataDir: string;
}

export interface AppSettings {
  dataDir: string;
  apiPort: number;
  maxConcurrent: number;
  maxLaunches: number;
}

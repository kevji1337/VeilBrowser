import fs from 'node:fs';
import path from 'node:path';
import type { RunMode } from '../shared/types';

export interface RunFileData {
  runId: string;
  profileId: string;
  mode: RunMode;
  pid: number;
  controlPort: number;
  cdpPort: number | null;
  wsEndpoint: string | null;
  exitIp: string | null;
  startedAt: number;
}

export function getRunFilePath(runsDir: string, profileId: string): string {
  return path.join(runsDir, `${profileId}.json`);
}

export function writeRunFile(runsDir: string, data: RunFileData): void {
  fs.mkdirSync(runsDir, { recursive: true });
  const target = getRunFilePath(runsDir, data.profileId);
  const tmp = `${target}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, target);
}

export function readRunFile(runsDir: string, profileId: string): RunFileData | null {
  const target = getRunFilePath(runsDir, profileId);
  if (!fs.existsSync(target)) return null;
  try {
    return JSON.parse(fs.readFileSync(target, 'utf8')) as RunFileData;
  } catch {
    return null;
  }
}

export function removeRunFile(runsDir: string, profileId: string): void {
  const target = getRunFilePath(runsDir, profileId);
  if (fs.existsSync(target)) {
    try {
      fs.unlinkSync(target);
    } catch {
      // ignore
    }
  }
}

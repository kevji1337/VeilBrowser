import fs from 'node:fs';
import path from 'node:path';
import type { ProcessManager } from './process-manager';

export interface CookieRobotJobInput {
  profileIds: string[];
  urls: string[];
  headless?: boolean;
  minDwellSec?: number;
  maxDwellSec?: number;
  shuffle?: boolean;
  concurrency?: number;
}

export interface CookieRobotItemState {
  profileId: string;
  status: 'queued' | 'running' | 'done' | 'error';
  error?: string;
}

export interface CookieRobotStatus {
  active: boolean;
  total: number;
  completed: number;
  items: CookieRobotItemState[];
}

function resolveCookieRobotScript(): string {
  const candidates = [
    path.resolve(process.cwd(), 'scripts', 'cookie-robot-task.js'),
    path.join(__dirname, '../../scripts/cookie-robot-task.js'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

let currentState: CookieRobotStatus = {
  active: false,
  total: 0,
  completed: 0,
  items: [],
};

export function getCookieRobotStatus(): CookieRobotStatus {
  return currentState;
}

export async function startCookieRobot(
  pm: ProcessManager,
  input: CookieRobotJobInput
): Promise<CookieRobotStatus> {
  if (currentState.active) {
    throw new Error('Cookie Robot уже запущен — дождись завершения текущей задачи');
  }
  const urls = input.urls.map((u) => u.trim()).filter(Boolean);
  if (urls.length === 0) throw new Error('Укажи хотя бы один сайт для прогрева');
  if (input.profileIds.length === 0) throw new Error('Выбери хотя бы один профиль');

  const scriptPath = resolveCookieRobotScript();
  const concurrency = Math.max(1, Math.min(5, Number(input.concurrency || 3)));

  currentState = {
    active: true,
    total: input.profileIds.length,
    completed: 0,
    items: input.profileIds.map((profileId) => ({ profileId, status: 'queued' })),
  };

  const queue = [...currentState.items];

  // Run in background so IPC returns immediately and UI polls live progress
  (async () => {
    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length > 0) {
        const item = queue.shift();
        if (!item) break;
        item.status = 'running';
        try {
          await pm.startProfile(item.profileId, {
            mode: 'script',
            headless: Boolean(input.headless),
            scriptPath,
            scriptParams: {
              urls,
              minDwellSec: input.minDwellSec ?? 5,
              maxDwellSec: input.maxDwellSec ?? 12,
              shuffle: input.shuffle !== false,
            },
          });
          // Wait for runner to finish (polls run_status every 1s up to 15 min)
          const deadline = Date.now() + 15 * 60 * 1000;
          while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 1000));
            if (!pm.isProfileActive(item.profileId)) break;
          }
          item.status = 'done';
        } catch (err: any) {
          item.status = 'error';
          item.error = err?.message || String(err);
        } finally {
          currentState.completed++;
        }
      }
    });
    await Promise.all(workers);
    currentState.active = false;
  })();

  return currentState;
}

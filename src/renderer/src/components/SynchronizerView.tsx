import React, { useEffect, useState } from 'react';
import { LayoutGrid, Play, Radio, Square } from 'lucide-react';
import type { ProfileRecord } from '@shared/types';
import { CustomCheckbox, CustomSelect, ToggleSwitch } from './ui';

interface Props {
  profiles: ProfileRecord[];
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export function SynchronizerView({ profiles, onNotify }: Props) {
  const runningChrome = profiles.filter(
    (p) => p.engine === 'chromium' && p.runStatus === 'running' && p.activeRun?.cdpPort
  );

  const [masterId, setMasterId] = useState<string>('');
  const [slaveIds, setSlaveIds] = useState<Set<string>>(new Set());
  const [minDelayMs, setMinDelayMs] = useState(25);
  const [maxDelayMs, setMaxDelayMs] = useState(110);
  const [pixelJitter, setPixelJitter] = useState(2);
  const [syncNav, setSyncNav] = useState(true);
  const [status, setStatus] = useState<{
    active: boolean;
    masterProfileId: string | null;
    slaveProfileIds: string[];
    eventsRelayed: number;
  }>({ active: false, masterProfileId: null, slaveProfileIds: [], eventsRelayed: 0 });

  useEffect(() => {
    const poll = async () => {
      try {
        setStatus(await window.antyApi.sync.status());
      } catch {}
    };
    poll();
    const t = setInterval(poll, 1500);
    return () => clearInterval(t);
  }, []);

  const toggleSlave = (id: string) => {
    setSlaveIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="flex flex-col h-full">
      <header className="px-5 py-3.5 border-b border-zinc-800/80 flex items-center justify-between">
        <div>
          <h1 className="text-base font-semibold">Синхронизатор окон (Master → Slaves)</h1>
          <p className="text-xs text-zinc-400">
            Управляй одним главным окном Chromium — клики, скролл, ввод текста и переходы повторяются в выбранных окнах с человеческим джиттером
          </p>
        </div>
        <button
          onClick={async () => {
            const res = await window.antyApi.sync.tile();
            onNotify(`Расставлено окон плиткой: ${res.tiled}`);
          }}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-sm text-zinc-200 cursor-pointer"
        >
          <LayoutGrid className="w-4 h-4 text-indigo-400" />
          Расставить окна плиткой
        </button>
      </header>

      <div className="flex-1 overflow-auto p-6 space-y-5 max-w-4xl">
        {runningChrome.length < 2 ? (
          <div className="p-8 rounded-2xl bg-zinc-900/60 border border-zinc-800 text-center space-y-2">
            <Radio className="w-8 h-8 text-zinc-500 mx-auto" />
            <div className="text-sm text-zinc-200 font-medium">
              Запусти минимум 2 Chromium-профиля для синхронизации
            </div>
            <div className="text-xs text-zinc-500">
              Сейчас запущено Chromium-профилей с активным CDP: {runningChrome.length}
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <section className="p-4 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-3">
                <h2 className="text-xs font-semibold uppercase text-zinc-400">
                  1. Главное окно (Master)
                </h2>
                <CustomSelect
                  value={masterId}
                  onChange={(v) => {
                    setMasterId(v);
                    setSlaveIds((prev) => {
                      const next = new Set(prev);
                      next.delete(v);
                      return next;
                    });
                  }}
                  placeholder="Выбери главный профиль..."
                  options={runningChrome.map((p) => ({
                    value: p.id,
                    label: p.name,
                    sublabel: `CDP:${p.activeRun?.cdpPort}`,
                    color: '#10b981',
                  }))}
                />

                <div className="pt-2 space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase text-zinc-400">
                    Человеческий джиттер (антидетект)
                  </h3>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] text-zinc-500 mb-1">Мин. мс</label>
                      <input
                        type="number"
                        min={0}
                        max={1000}
                        value={minDelayMs}
                        onChange={(e) => setMinDelayMs(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-500 mb-1">Макс. мс</label>
                      <input
                        type="number"
                        min={0}
                        max={2000}
                        value={maxDelayMs}
                        onChange={(e) => setMaxDelayMs(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-zinc-500 mb-1">±px разброс</label>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        value={pixelJitter}
                        onChange={(e) => setPixelJitter(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={syncNav}
                    onChange={setSyncNav}
                    label="Синхронизировать переходы по URL"
                  />
                </div>
              </section>

              <section className="p-4 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase text-zinc-400">
                    2. Ведомые окна (Slaves)
                  </h2>
                  <button
                    type="button"
                    onClick={() =>
                      setSlaveIds(
                        new Set(runningChrome.filter((p) => p.id !== masterId).map((p) => p.id))
                      )
                    }
                    className="text-xs text-indigo-400 hover:text-indigo-300 cursor-pointer"
                  >
                    Выбрать все
                  </button>
                </div>

                <div className="space-y-2 max-h-56 overflow-auto">
                  {runningChrome
                    .filter((p) => p.id !== masterId)
                    .map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between p-2.5 rounded-xl bg-zinc-950 border border-zinc-800/80"
                      >
                        <CustomCheckbox
                          checked={slaveIds.has(p.id)}
                          onChange={() => toggleSlave(p.id)}
                          label={p.name}
                        />
                        <span className="text-[11px] font-mono text-zinc-500">
                          CDP:{p.activeRun?.cdpPort}
                        </span>
                      </div>
                    ))}
                </div>
              </section>
            </div>

            <div className="flex items-center justify-between p-4 rounded-2xl bg-zinc-900/60 border border-zinc-800">
              <div className="text-xs text-zinc-300">
                Статус:{' '}
                {status.active ? (
                  <span className="text-emerald-400 font-medium">
                    Активен (передано событий: {status.eventsRelayed})
                  </span>
                ) : (
                  <span className="text-zinc-500">Остановлен</span>
                )}
              </div>

              {status.active ? (
                <button
                  onClick={async () => {
                    setStatus(await window.antyApi.sync.stop());
                    onNotify('Синхронизация остановлена');
                  }}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600/20 hover:bg-red-600/30 border border-red-500/40 text-sm font-medium text-red-300 cursor-pointer"
                >
                  <Square className="w-4 h-4" />
                  Остановить синхронизацию
                </button>
              ) : (
                <button
                  onClick={async () => {
                    try {
                      const next = await window.antyApi.sync.start({
                        masterProfileId: masterId,
                        slaveProfileIds: Array.from(slaveIds),
                        minDelayMs,
                        maxDelayMs,
                        pixelJitter,
                        syncNavigation: syncNav,
                      });
                      setStatus(next);
                      onNotify(`Синхронизация запущена (${next.slaveProfileIds.length} ведомых)`);
                    } catch (err: any) {
                      onNotify(err?.message || 'Ошибка запуска синхронизатора', 'err');
                    }
                  }}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  Запустить синхронизацию
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

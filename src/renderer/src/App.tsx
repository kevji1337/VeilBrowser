import React, { useCallback, useEffect, useState } from 'react';
import {
  Globe,
  HardDrive,
  Layers,
  Puzzle,
  Radio,
  RefreshCw,
  Settings,
  Square,
} from 'lucide-react';
import type {
  AccountStatus,
  BookmarkRecord,
  ExtensionRecord,
  ProfileRecord,
  ProxyRecord,
  SystemHealth,
  Tag,
} from '@shared/types';
import { ProfilesView } from './components/ProfilesView';
import { ProxiesView } from './components/ProxiesView';
import { ExtensionsView } from './components/ExtensionsView';
import { SettingsView } from './components/SettingsView';
import { SynchronizerView } from './components/SynchronizerView';

type TabKey = 'profiles' | 'proxies' | 'extensions' | 'synchronizer' | 'settings';

export default function App() {
  const [tab, setTab] = useState<TabKey>('profiles');
  const [profiles, setProfiles] = useState<ProfileRecord[]>([]);
  const [proxies, setProxies] = useState<ProxyRecord[]>([]);
  const [extensions, setExtensions] = useState<ExtensionRecord[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [statuses, setStatuses] = useState<AccountStatus[]>([]);
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const notify = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [pList, pxList, extList, tList, sList, bmList, h] = await Promise.all([
        window.antyApi.profiles.list(),
        window.antyApi.proxies.list(),
        window.antyApi.extensions.list(),
        window.antyApi.tags.list(),
        window.antyApi.statuses.list(),
        window.antyApi.bookmarks.list(),
        window.antyApi.system.health(),
      ]);
      setProfiles(pList);
      setProxies(pxList);
      setExtensions(extList);
      setTags(tList);
      setStatuses(sList);
      setBookmarks(bmList);
      setHealth(h);
    } catch (err: any) {
      notify(err?.message || 'Ошибка загрузки данных', 'err');
    }
  }, [notify]);

  useEffect(() => {
    refreshAll();
    const timer = setInterval(refreshAll, 3000);
    return () => clearInterval(timer);
  }, [refreshAll]);

  const navItems: Array<{ key: TabKey; label: string; icon: React.ReactNode; badge?: number }> = [
    { key: 'profiles', label: 'Профили', icon: <Layers className="w-4 h-4" />, badge: profiles.length },
    { key: 'proxies', label: 'Прокси', icon: <Globe className="w-4 h-4" />, badge: proxies.length },
    { key: 'extensions', label: 'Расширения', icon: <Puzzle className="w-4 h-4" />, badge: extensions.length },
    { key: 'synchronizer', label: 'Синхронизатор', icon: <Radio className="w-4 h-4" /> },
    { key: 'settings', label: 'Закладки и система', icon: <Settings className="w-4 h-4" /> },
  ];

  const usedRamGb = health ? Math.max(0, health.totalRamGb - health.freeRamGb) : 0;
  const ramPct = health ? Math.min(100, Math.round((usedRamGb / health.totalRamGb) * 100)) : 0;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Sidebar */}
      <aside className="w-60 shrink-0 border-r border-zinc-800/80 bg-zinc-950 flex flex-col justify-between">
        <div>
          <div className="px-4 py-4 border-b border-zinc-800/80 flex items-center gap-2.5">
            <img
              src="./avatar.png"
              alt="VeilBrowser"
              className="w-9 h-9 rounded-xl object-cover border border-indigo-500/30 shadow-lg shadow-indigo-600/20"
            />
            <div>
              <div className="font-semibold text-sm tracking-tight">VeilBrowser</div>
              <div className="text-[11px] text-zinc-400">Chromium + Camoufox</div>
            </div>
          </div>

          <nav className="p-2.5 space-y-1">
            {navItems.map((item) => {
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => setTab(item.key)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm transition-colors cursor-pointer ${
                    active
                      ? 'bg-indigo-600/15 text-indigo-300 font-medium border border-indigo-500/30'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    {item.icon}
                    {item.label}
                  </span>
                  {typeof item.badge === 'number' && (
                    <span
                      className={`text-xs px-1.5 py-0.5 rounded-md ${
                        active ? 'bg-indigo-500/20 text-indigo-300' : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom system monitor */}
        <div className="p-3 m-2.5 rounded-xl bg-zinc-900/70 border border-zinc-800/80 space-y-2.5 text-xs">
          <div className="flex items-center justify-between text-zinc-300">
            <span className="flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-indigo-400" />
              Активные окна
            </span>
            <span className="font-mono font-semibold text-emerald-400">
              {health?.runningProfiles ?? 0} / {health?.maxConcurrent ?? 20}
            </span>
          </div>

          <div>
            <div className="flex justify-between text-[11px] text-zinc-400 mb-1">
              <span>ОЗУ свободно</span>
              <span className="font-mono">
                {health ? `${health.freeRamGb} / ${health.totalRamGb} ГБ` : '...'}
              </span>
            </div>
            <div className="h-1.5 w-full bg-zinc-800 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  ramPct > 85 ? 'bg-red-500' : ramPct > 70 ? 'bg-amber-500' : 'bg-indigo-500'
                }`}
                style={{ width: `${ramPct}%` }}
              />
            </div>
          </div>

          <div className="flex gap-1.5 pt-1">
            <button
              onClick={refreshAll}
              className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
              title="Обновить"
            >
              <RefreshCw className="w-3 h-3" />
              Обновить
            </button>
            {(health?.runningProfiles ?? 0) > 0 && (
              <button
                onClick={async () => {
                  await window.antyApi.profiles.stopAll();
                  notify('Все профили остановлены');
                  refreshAll();
                }}
                className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-red-500/15 hover:bg-red-500/25 text-red-400 border border-red-500/30 cursor-pointer"
                title="Остановить все"
              >
                <Square className="w-3 h-3" />
                Стоп
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden bg-zinc-950">
        {tab === 'profiles' && (
          <ProfilesView
            profiles={profiles}
            proxies={proxies}
            tags={tags}
            statuses={statuses}
            extensions={extensions}
            onRefresh={refreshAll}
            onNotify={notify}
          />
        )}
        {tab === 'proxies' && (
          <ProxiesView proxies={proxies} onRefresh={refreshAll} onNotify={notify} />
        )}
        {tab === 'extensions' && (
          <ExtensionsView extensions={extensions} onRefresh={refreshAll} onNotify={notify} />
        )}
        {tab === 'synchronizer' && (
          <SynchronizerView profiles={profiles} onNotify={notify} />
        )}
        {tab === 'settings' && (
          <SettingsView
            tags={tags}
            statuses={statuses}
            bookmarks={bookmarks}
            health={health}
            onRefresh={refreshAll}
            onNotify={notify}
          />
        )}
      </main>

      {/* Toast notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl text-sm shadow-2xl border backdrop-blur ${
            toast.type === 'err'
              ? 'bg-red-950/90 border-red-500/40 text-red-200'
              : 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}

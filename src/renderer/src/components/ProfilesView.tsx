import React, { useMemo, useState } from 'react';
import { Bot, Cookie, Copy, Dices, Download, Edit3, FileText, Fingerprint, Layers, Play, Plus, Search, Square, Trash2, Upload } from 'lucide-react';
import type {
  AccountStatus,
  BrowserEngine,
  ExtensionRecord,
  FingerprintSummary,
  GeoPolicy,
  OsType,
  ProfileRecord,
  ProxyRecord,
  Tag,
} from '@shared/types';
import { ConfirmDialog, CustomCheckbox, CustomSelect, ModalDialog, ToggleSwitch } from './ui';

interface Props {
  profiles: ProfileRecord[];
  proxies: ProxyRecord[];
  tags: Tag[];
  statuses: AccountStatus[];
  extensions: ExtensionRecord[];
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export function ProfilesView({
  profiles,
  proxies,
  tags,
  statuses,
  extensions,
  onRefresh,
  onNotify,
}: Props) {
  const [search, setSearch] = useState('');
  const [filterTag, setFilterTag] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterEngine, setFilterEngine] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());

  // Modals
  const [editModal, setEditModal] = useState<{ open: boolean; profile?: ProfileRecord }>({ open: false });
  const [bulkOpen, setBulkOpen] = useState(false);
  const [logModal, setLogModal] = useState<{ open: boolean; name: string; content: string }>({
    open: false,
    name: '',
    content: '',
  });
  const [cookieModal, setCookieModal] = useState<{
    open: boolean;
    profile?: ProfileRecord;
    tab: 'import' | 'export';
    importText: string;
    exportText: string;
    loading: boolean;
  }>({ open: false, tab: 'import', importText: '', exportText: '', loading: false });
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    description?: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [robotModal, setRobotModal] = useState<{
    open: boolean;
    profileIds: string[];
    urlsText: string;
    headless: boolean;
    minDwellSec: number;
    maxDwellSec: number;
  }>({
    open: false,
    profileIds: [],
    urlsText: 'https://wikipedia.org\nhttps://github.com\nhttps://bbc.com\nhttps://reddit.com\nhttps://amazon.com',
    headless: true,
    minDwellSec: 5,
    maxDwellSec: 12,
  });

  // Single create/edit form state
  const [fName, setFName] = useState('');
  const [fEngine, setFEngine] = useState<BrowserEngine>('chromium');
  const [fOs, setFOs] = useState<OsType>('windows');
  const [fProxyId, setFProxyId] = useState<string>('');
  const [fGeoPolicy, setFGeoPolicy] = useState<GeoPolicy>('strict_country');
  const [fStatusId, setFStatusId] = useState<string>('');
  const [fNotes, setFNotes] = useState('');
  const [fTagIds, setFTagIds] = useState<number[]>([]);
  const [fExtIds, setFExtIds] = useState<string[]>([]);
  const [fStartUrl, setFStartUrl] = useState('');
  const [fFingerprintJson, setFFingerprintJson] = useState<string | undefined>(undefined);
  const [fFingerprintSummary, setFFingerprintSummary] = useState<FingerprintSummary | null>(null);
  const [fpLoading, setFpLoading] = useState(false);

  // Bulk create state
  const [bPrefix, setBPrefix] = useState('Acc');
  const [bCount, setBCount] = useState(10);
  const [bEngine, setBEngine] = useState<BrowserEngine>('chromium');
  const [bOs, setBOs] = useState<OsType>('windows');
  const [bAssignProxies, setBAssignProxies] = useState(true);
  const [bTagIds, setBTagIds] = useState<number[]>([]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return profiles.filter((p) => {
      if (q && !p.name.toLowerCase().includes(q) && !p.notes.toLowerCase().includes(q)) return false;
      if (filterEngine !== 'all' && p.engine !== filterEngine) return false;
      if (filterStatus !== 'all' && String(p.accountStatusId ?? '') !== filterStatus) return false;
      if (filterTag !== 'all' && !p.tags.some((t) => String(t.id) === filterTag)) return false;
      return true;
    });
  }, [profiles, search, filterEngine, filterStatus, filterTag]);

  const rollFingerprint = async (engine: BrowserEngine, os: OsType) => {
    setFpLoading(true);
    try {
      const res = await window.antyApi.profiles.previewFingerprint(engine, os);
      setFFingerprintJson(res.fingerprintJson);
      setFFingerprintSummary(res.summary);
    } catch (err: any) {
      onNotify(err?.message || 'Ошибка генерации отпечатка', 'err');
    } finally {
      setFpLoading(false);
    }
  };

  const openCreateModal = async () => {
    setFName(`Profile-${profiles.length + 1}`);
    setFEngine('chromium');
    setFOs('windows');
    setFProxyId('');
    setFGeoPolicy('strict_country');
    setFStatusId(statuses[0] ? String(statuses[0].id) : '');
    setFNotes('');
    setFTagIds([]);
    setFExtIds([]);
    setFStartUrl('');
    setFFingerprintJson(undefined);
    setFFingerprintSummary(null);
    setEditModal({ open: true, profile: undefined });
    await rollFingerprint('chromium', 'windows');
  };

  const openEditModal = (p: ProfileRecord) => {
    setFName(p.name);
    setFEngine(p.engine);
    setFOs(p.os);
    setFProxyId(p.proxyId || '');
    setFGeoPolicy(p.geoPolicy);
    setFStatusId(p.accountStatusId ? String(p.accountStatusId) : '');
    setFNotes(p.notes);
    setFTagIds(p.tags.map((t) => t.id));
    setFExtIds(p.extensionIds);
    setFStartUrl(p.launchOpts?.startUrl || '');
    setFFingerprintJson(undefined);
    setFFingerprintSummary(p.fingerprintSummary);
    setEditModal({ open: true, profile: p });
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name: fName.trim(),
        engine: fEngine,
        os: fOs,
        proxyId: fProxyId || null,
        geoPolicy: fGeoPolicy,
        accountStatusId: fStatusId ? Number(fStatusId) : null,
        notes: fNotes,
        tagIds: fTagIds,
        extensionIds: fExtIds,
        launchOpts: { startUrl: fStartUrl.trim() || undefined },
        ...(fFingerprintJson ? { fingerprintJson: fFingerprintJson } : {}),
      };
      if (editModal.profile) {
        await window.antyApi.profiles.update(editModal.profile.id, payload);
        onNotify(`Профиль "${payload.name}" обновлён`);
      } else {
        await window.antyApi.profiles.create(payload);
        onNotify(`Профиль "${payload.name}" создан`);
      }
      setEditModal({ open: false });
      onRefresh();
    } catch (err: any) {
      onNotify(err?.message || 'Ошибка сохранения', 'err');
    }
  };

  const submitBulkCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await window.antyApi.profiles.bulkCreate({
        prefix: bPrefix.trim() || 'Profile',
        count: bCount,
        engine: bEngine,
        os: bOs,
        assignUnusedProxies: bAssignProxies,
        tagIds: bTagIds,
      });
      onNotify(`Создано профилей: ${created.length} (у каждого свой уникальный отпечаток)`);
      setBulkOpen(false);
      onRefresh();
    } catch (err: any) {
      onNotify(err?.message || 'Ошибка массового создания', 'err');
    }
  };

  const toggleRun = async (p: ProfileRecord) => {
    setBusyIds((prev) => new Set(prev).add(p.id));
    try {
      if (p.runStatus === 'running' || p.runStatus === 'starting') {
        await window.antyApi.profiles.stop(p.id);
        onNotify(`Профиль "${p.name}" остановлен`);
      } else {
        await window.antyApi.profiles.start(p.id, { headless: false });
        onNotify(`Профиль "${p.name}" запущен`);
      }
      onRefresh();
    } catch (err: any) {
      onNotify(err?.message || 'Ошибка запуска/остановки', 'err');
      onRefresh();
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(p.id);
        return next;
      });
    }
  };

  const handleBulkAction = async (action: 'start' | 'stop' | 'delete') => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;

    const runAction = async () => {
      for (const id of ids) {
        try {
          if (action === 'start') await window.antyApi.profiles.start(id, { headless: false });
          if (action === 'stop') await window.antyApi.profiles.stop(id);
          if (action === 'delete') await window.antyApi.profiles.delete(id);
        } catch (err: any) {
          onNotify(err?.message || 'Ошибка массового действия', 'err');
        }
      }
      setSelectedIds(new Set());
      onRefresh();
    };

    if (action === 'delete') {
      setConfirmState({
        open: true,
        title: `Удалить выбранные профили (${ids.length})?`,
        description: 'Файлы сессий, cookies, локальное хранилище и отпечатки этих профилей будут удалены с диска без возможности восстановления.',
        onConfirm: async () => {
          await runAction();
          setConfirmState(null);
          onNotify(`Удалено профилей: ${ids.length}`);
        },
      });
      return;
    }

    await runAction();
  };

  const openLogs = async (p: ProfileRecord) => {
    const content = await window.antyApi.profiles.logs(p.id);
    setLogModal({ open: true, name: p.name, content: content || 'Лог пока пуст.' });
  };

  const openCookiesModal = async (p: ProfileRecord) => {
    setCookieModal({
      open: true,
      profile: p,
      tab: 'import',
      importText: '',
      exportText: '',
      loading: true,
    });
    try {
      const cookies = await window.antyApi.profiles.exportCookies(p.id);
      setCookieModal((prev) => ({
        ...prev,
        exportText: JSON.stringify(cookies, null, 2),
        loading: false,
      }));
    } catch {
      setCookieModal((prev) => ({ ...prev, exportText: '[]', loading: false }));
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header toolbar */}
      <header className="px-5 py-3.5 border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск по имени или заметке..."
              className="pl-9 pr-3 py-1.5 w-60 rounded-lg bg-zinc-900 border border-zinc-800 text-sm focus:outline-none focus:border-indigo-500 transition-colors"
            />
          </div>

          <CustomSelect
            compact
            className="w-36"
            value={filterEngine}
            onChange={setFilterEngine}
            options={[
              { value: 'all', label: 'Все движки' },
              { value: 'chromium', label: 'Chromium', color: '#38bdf8' },
              { value: 'camoufox', label: 'Camoufox (FF)', color: '#fb923c' },
            ]}
          />

          <CustomSelect
            compact
            className="w-36"
            value={filterStatus}
            onChange={setFilterStatus}
            options={[
              { value: 'all', label: 'Все статусы' },
              ...statuses.map((s) => ({ value: String(s.id), label: s.name, color: s.color })),
            ]}
          />

          <CustomSelect
            compact
            className="w-36"
            value={filterTag}
            onChange={setFilterTag}
            options={[
              { value: 'all', label: 'Все теги' },
              ...tags.map((t) => ({ value: String(t.id), label: t.name, color: t.color })),
            ]}
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={async () => {
              try {
                const res = await window.antyApi.profiles.importZip();
                if (res) {
                  onNotify(`Импортирован профиль "${res.name}"`);
                  onRefresh();
                }
              } catch (err: any) {
                onNotify(err?.message || 'Ошибка импорта ZIP', 'err');
              }
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-sm text-zinc-200 transition-colors cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Импорт ZIP
          </button>

          <button
            onClick={() => setBulkOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-sm text-zinc-200 transition-colors cursor-pointer"
          >
            <Layers className="w-4 h-4" />
            Массово
          </button>

          <button
            onClick={openCreateModal}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white shadow-lg shadow-indigo-600/20 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Создать профиль
          </button>
        </div>
      </header>

      {/* Bulk selection bar */}
      {selectedIds.size > 0 && (
        <div className="px-5 py-2 bg-indigo-950/40 border-b border-indigo-500/30 flex items-center justify-between text-sm">
          <span className="text-indigo-200">Выбрано профилей: {selectedIds.size}</span>
          <div className="flex items-center gap-2">
            <button
              onClick={() =>
                setRobotModal((prev) => ({
                  ...prev,
                  open: true,
                  profileIds: Array.from(selectedIds),
                }))
              }
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/35 text-indigo-200 border border-indigo-500/35 cursor-pointer"
            >
              <Bot className="w-3.5 h-3.5" />
              Cookie Robot
            </button>
            <button
              onClick={() => handleBulkAction('start')}
              className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 cursor-pointer"
            >
              Запустить
            </button>
            <button
              onClick={() => handleBulkAction('stop')}
              className="px-2.5 py-1 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/30 cursor-pointer"
            >
              Остановить
            </button>
            <button
              onClick={() => handleBulkAction('delete')}
              className="px-2.5 py-1 rounded-lg bg-red-600/20 hover:bg-red-600/30 text-red-300 border border-red-500/30 cursor-pointer"
            >
              Удалить
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="flex-1 overflow-auto">
        {filtered.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-zinc-500 gap-3">
            <Layers className="w-10 h-10 opacity-40" />
            <div className="text-sm">Профилей пока нет — нажми «Создать профиль» или «Массово»</div>
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-zinc-950/95 backdrop-blur border-b border-zinc-800 text-xs uppercase text-zinc-400">
              <tr>
                <th className="py-3 pl-5 pr-2 w-10">
                  <CustomCheckbox
                    checked={selectedIds.size === filtered.length && filtered.length > 0}
                    onChange={(checked) =>
                      setSelectedIds(checked ? new Set(filtered.map((p) => p.id)) : new Set())
                    }
                  />
                </th>
                <th className="py-3 px-3">Профиль / Отпечаток</th>
                <th className="py-3 px-3">Запуск</th>
                <th className="py-3 px-3">Статус аккаунта</th>
                <th className="py-3 px-3">Прокси / Гео</th>
                <th className="py-3 px-3">Теги</th>
                <th className="py-3 px-3">Заметки</th>
                <th className="py-3 pr-5 pl-3 text-right">Действия</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60">
              {filtered.map((p) => {
                const isRunning = p.runStatus === 'running' || p.runStatus === 'starting';
                const isBusy = busyIds.has(p.id) || p.runStatus === 'starting' || p.runStatus === 'stopping';
                return (
                  <tr key={p.id} className="hover:bg-zinc-900/50 transition-colors">
                    <td className="py-2.5 pl-5 pr-2">
                      <CustomCheckbox
                        checked={selectedIds.has(p.id)}
                        onChange={() => toggleSelect(p.id)}
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-zinc-100">{p.name}</div>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                            p.engine === 'chromium'
                              ? 'bg-sky-500/15 text-sky-300 border border-sky-500/25'
                              : 'bg-orange-500/15 text-orange-300 border border-orange-500/25'
                          }`}
                        >
                          {p.engine === 'chromium' ? 'Chromium' : 'Camoufox'}
                        </span>
                        <span className="text-[11px] text-zinc-500">
                          {p.os} · {p.fingerprintSummary?.screen} · {p.fingerprintSummary?.cpu}c/{p.fingerprintSummary?.ram}GB
                        </span>
                        {p.activeRun?.cdpPort && (
                          <span className="text-[10px] font-mono text-emerald-400/80">
                            CDP:{p.activeRun.cdpPort}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-2.5 px-3">
                      <button
                        disabled={isBusy}
                        onClick={() => toggleRun(p)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                          isRunning
                            ? 'bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/30'
                            : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30'
                        }`}
                      >
                        {isRunning ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        {p.runStatus === 'starting'
                          ? 'Запуск...'
                          : p.runStatus === 'stopping'
                          ? 'Стоп...'
                          : isRunning
                          ? 'Стоп'
                          : 'Старт'}
                      </button>
                    </td>

                    <td className="py-2.5 px-3 w-36">
                      <CustomSelect
                        compact
                        value={p.accountStatusId ? String(p.accountStatusId) : ''}
                        onChange={async (val) => {
                          await window.antyApi.profiles.update(p.id, {
                            accountStatusId: val ? Number(val) : null,
                          });
                          onRefresh();
                        }}
                        options={[
                          { value: '', label: 'Без статуса', color: '#71717a' },
                          ...statuses.map((s) => ({
                            value: String(s.id),
                            label: s.name,
                            color: s.color,
                          })),
                        ]}
                      />
                    </td>

                    <td className="py-2.5 px-3">
                      {p.proxy ? (
                        <div>
                          <div className="flex items-center gap-1.5 text-xs text-zinc-200 font-mono">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                p.proxy.status === 'ok'
                                  ? 'bg-emerald-400'
                                  : p.proxy.status === 'dead'
                                  ? 'bg-red-500'
                                  : 'bg-amber-400 animate-pulse'
                              }`}
                              title={
                                p.proxy.status === 'ok'
                                  ? 'Прокси работает'
                                  : p.proxy.status === 'dead'
                                  ? 'Прокси недоступен'
                                  : 'Идёт проверка прокси'
                              }
                            />
                            {p.proxy.protocol.toUpperCase()} {p.proxy.host}:{p.proxy.port}
                          </div>
                          <div className="text-[11px] text-zinc-400">
                            {p.proxy.status === 'dead' ? (
                              <span className="text-red-400">Прокси мёртв — запуск заблокирован</span>
                            ) : (
                              <>
                                {p.geoCountry || p.proxy.lastCountry || 'Проверка...'}{' '}
                                {p.geo?.city ? `· ${p.geo.city}` : ''}{' '}
                                {p.geo?.ip ? `(${p.geo.ip})` : ''}
                              </>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs text-red-400/90">
                          <span className="w-2 h-2 rounded-full bg-red-500" />
                          Нет прокси (запуск заблокирован)
                        </span>
                      )}
                    </td>

                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap gap-1">
                        {p.tags.map((t) => (
                          <span
                            key={t.id}
                            className="text-[11px] px-1.5 py-0.5 rounded-md border"
                            style={{
                              backgroundColor: `${t.color}20`,
                              borderColor: `${t.color}50`,
                              color: t.color,
                            }}
                          >
                            {t.name}
                          </span>
                        ))}
                      </div>
                    </td>

                    <td className="py-2.5 px-3 max-w-[180px]">
                      <div className="text-xs text-zinc-400 truncate" title={p.notes}>
                        {p.notes || '—'}
                      </div>
                    </td>

                    <td className="py-2.5 pr-5 pl-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => openEditModal(p)}
                          className="p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 cursor-pointer"
                          title="Редактировать"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={async () => {
                            try {
                              const cloned = await window.antyApi.profiles.clone(p.id);
                              onNotify(`Создана копия "${cloned.name}" с новым отпечатком`);
                              onRefresh();
                            } catch (err: any) {
                              onNotify(err?.message || 'Ошибка клонирования', 'err');
                            }
                          }}
                          className="p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-indigo-300 cursor-pointer"
                          title="Дублировать профиль (новый отпечаток)"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => openCookiesModal(p)}
                          className="p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-amber-300 cursor-pointer"
                          title="Cookies (Импорт / Экспорт)"
                        >
                          <Cookie className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => openLogs(p)}
                          className="p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 cursor-pointer"
                          title="Логи запуска"
                        >
                          <FileText className="w-4 h-4" />
                        </button>
                        <button
                          onClick={async () => {
                            try {
                              const out = await window.antyApi.profiles.exportZip(p.id);
                              if (out) onNotify(`Экспортировано: ${out}`);
                            } catch (err: any) {
                              onNotify(err?.message || 'Ошибка экспорта', 'err');
                            }
                          }}
                          className="p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 cursor-pointer"
                          title="Экспорт в ZIP"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() =>
                            setConfirmState({
                              open: true,
                              title: `Удалить профиль «${p.name}»?`,
                              description:
                                'Все cookies, логины, локальные данные браузера и цифровой отпечаток этого профиля будут удалены безвозвратно.',
                              onConfirm: async () => {
                                try {
                                  await window.antyApi.profiles.delete(p.id);
                                  onNotify(`Профиль «${p.name}» удалён`);
                                  onRefresh();
                                } catch (err: any) {
                                  onNotify(err?.message || 'Ошибка удаления', 'err');
                                } finally {
                                  setConfirmState(null);
                                }
                              },
                            })
                          }
                          className="p-1.5 rounded-md hover:bg-red-500/15 text-zinc-400 hover:text-red-400 cursor-pointer"
                          title="Удалить"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Create / Edit Profile Modal (native <dialog> with sticky header & footer) */}
      <ModalDialog
        open={editModal.open}
        onClose={() => setEditModal({ open: false })}
        title={editModal.profile ? 'Редактировать профиль' : 'Новый профиль'}
        maxWidthClass="w-[600px]"
        footer={
          <>
            <button
              type="button"
              onClick={() => setEditModal({ open: false })}
              className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 transition-colors cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              form="veil-profile-form"
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white shadow-lg shadow-indigo-600/20 transition-colors cursor-pointer"
            >
              Сохранить
            </button>
          </>
        }
      >
        <form id="veil-profile-form" onSubmit={saveProfile} className="grid grid-cols-2 gap-3">
          <div className="col-span-2">
            <label className="block text-xs text-zinc-400 mb-1">Название профиля</label>
            <input
              required
              autoFocus
              value={fName}
              onChange={(e) => setFName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Движок браузера</label>
            <CustomSelect
              value={fEngine}
              onChange={(val) => {
                const next = val as BrowserEngine;
                setFEngine(next);
                rollFingerprint(next, fOs);
              }}
              options={[
                { value: 'chromium', label: 'Chromium', sublabel: 'расширения, CDP', color: '#38bdf8' },
                { value: 'camoufox', label: 'Camoufox', sublabel: 'Firefox C++', color: '#fb923c' },
              ]}
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">ОС отпечатка</label>
            <CustomSelect
              value={fOs}
              onChange={(val) => {
                const next = val as OsType;
                setFOs(next);
                rollFingerprint(fEngine, next);
              }}
              options={[
                { value: 'windows', label: 'Windows (рекомендуется)' },
                { value: 'macos', label: 'macOS' },
                { value: 'linux', label: 'Linux' },
              ]}
            />
            {fOs !== 'windows' && (
              <p className="text-[10px] text-amber-400/90 mt-1">
                На Windows-хосте для максимальной чистоты шрифтов и голосов лучше использовать Windows.
              </p>
            )}
          </div>

          {/* Fingerprint generator card */}
          <div className="col-span-2 rounded-xl bg-zinc-950/90 border border-zinc-800 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-indigo-300">
                <Fingerprint className="w-4 h-4" />
                Цифровой отпечаток (фиксируется за профилем)
              </span>
              <button
                type="button"
                disabled={fpLoading}
                onClick={() => rollFingerprint(fEngine, fOs)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/35 text-xs font-medium text-indigo-200 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Dices className="w-3.5 h-3.5" />
                {fpLoading ? 'Генерация...' : 'Новый отпечаток'}
              </button>
            </div>

            {fFingerprintSummary ? (
              <div className="grid grid-cols-3 gap-2 text-[11px]">
                <div className="p-2 rounded-lg bg-zinc-900/80 border border-zinc-800/80">
                  <div className="text-zinc-500">Экран</div>
                  <div className="font-mono text-zinc-200 mt-0.5">{fFingerprintSummary.screen}</div>
                </div>
                <div className="p-2 rounded-lg bg-zinc-900/80 border border-zinc-800/80">
                  <div className="text-zinc-500">Железо</div>
                  <div className="font-mono text-zinc-200 mt-0.5">
                    {fFingerprintSummary.cpu} ядер / {fFingerprintSummary.ram} ГБ ОЗУ
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-zinc-900/80 border border-zinc-800/80">
                  <div className="text-zinc-500">Canvas / Audio Seed</div>
                  <div className="font-mono text-emerald-300 mt-0.5">
                    #{fFingerprintSummary.noiseSeed}
                  </div>
                </div>
                <div className="col-span-3 p-2 rounded-lg bg-zinc-900/80 border border-zinc-800/80">
                  <div className="text-zinc-500">Видеокарта (WebGL GPU)</div>
                  <div className="font-mono text-sky-300 mt-0.5 break-all">
                    {fFingerprintSummary.gpuRenderer}
                  </div>
                </div>
                <div className="col-span-3 p-2 rounded-lg bg-zinc-900/80 border border-zinc-800/80">
                  <div className="text-zinc-500">User-Agent ({fFingerprintSummary.platform})</div>
                  <div className="font-mono text-zinc-300 mt-0.5 break-all leading-relaxed">
                    {fFingerprintSummary.userAgent}
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-zinc-500">Нажми «Новый отпечаток», чтобы сгенерировать</div>
            )}
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Прокси</label>
            <CustomSelect
              value={fProxyId}
              onChange={setFProxyId}
              options={[
                { value: '', label: 'Без прокси' },
                ...proxies.map((px) => ({
                  value: px.id,
                  label: `${px.protocol.toUpperCase()} ${px.host}:${px.port}`,
                  sublabel: px.lastCountry || undefined,
                  color: px.status === 'ok' ? '#10b981' : px.status === 'dead' ? '#ef4444' : '#71717a',
                })),
              ]}
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Политика гео</label>
            <CustomSelect
              value={fGeoPolicy}
              onChange={(v) => setFGeoPolicy(v as GeoPolicy)}
              options={[
                { value: 'strict_country', label: 'Строго 1 страна' },
                { value: 'follow_ip', label: 'Следовать за IP' },
                { value: 'pinned', label: 'Закрепить гео' },
              ]}
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Статус аккаунта</label>
            <CustomSelect
              value={fStatusId}
              onChange={setFStatusId}
              options={[
                { value: '', label: 'Без статуса', color: '#71717a' },
                ...statuses.map((s) => ({
                  value: String(s.id),
                  label: s.name,
                  color: s.color,
                })),
              ]}
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Стартовая страница</label>
            <input
              value={fStartUrl}
              onChange={(e) => setFStartUrl(e.target.value)}
              placeholder="По умолчанию новая вкладка"
              className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>

          {tags.length > 0 && (
            <div className="col-span-2">
              <label className="block text-xs text-zinc-400 mb-1">Теги</label>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => {
                  const active = fTagIds.includes(t.id);
                  return (
                    <button
                      type="button"
                      key={t.id}
                      onClick={() =>
                        setFTagIds((prev) =>
                          active ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs border transition-colors cursor-pointer ${
                        active
                          ? 'bg-indigo-600/30 border-indigo-500 text-indigo-200'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                      }`}
                    >
                      {t.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {fEngine === 'chromium' && extensions.length > 0 && (
            <div className="col-span-2">
              <label className="block text-xs text-zinc-400 mb-1">Расширения Chromium</label>
              <div className="flex flex-wrap gap-1.5">
                {extensions.map((ext) => {
                  const active = ext.enabledForAll || fExtIds.includes(ext.id);
                  return (
                    <button
                      type="button"
                      key={ext.id}
                      disabled={ext.enabledForAll}
                      onClick={() =>
                        setFExtIds((prev) =>
                          prev.includes(ext.id)
                            ? prev.filter((x) => x !== ext.id)
                            : [...prev, ext.id]
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs border transition-colors cursor-pointer ${
                        active
                          ? 'bg-emerald-600/25 border-emerald-500/50 text-emerald-200'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                      }`}
                    >
                      {ext.name} {ext.enabledForAll ? '(глобально)' : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="col-span-2">
            <label className="block text-xs text-zinc-400 mb-1">Заметки</label>
            <textarea
              rows={2}
              value={fNotes}
              onChange={(e) => setFNotes(e.target.value)}
              placeholder="Логин, почта, комментарии..."
              className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>
        </form>
      </ModalDialog>

      {/* Bulk Create Modal */}
      <ModalDialog
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="Массовое создание профилей"
        maxWidthClass="w-[460px]"
        footer={
          <>
            <button
              type="button"
              onClick={() => setBulkOpen(false)}
              className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              form="veil-bulk-form"
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white cursor-pointer"
            >
              Создать {bCount} шт.
            </button>
          </>
        }
      >
        <form id="veil-bulk-form" onSubmit={submitBulkCreate} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Префикс имени</label>
              <input
                required
                autoFocus
                value={bPrefix}
                onChange={(e) => setBPrefix(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Количество (1–200)</label>
              <input
                type="number"
                min={1}
                max={200}
                value={bCount}
                onChange={(e) => setBCount(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Движок</label>
              <CustomSelect
                value={bEngine}
                onChange={(v) => setBEngine(v as BrowserEngine)}
                options={[
                  { value: 'chromium', label: 'Chromium', color: '#38bdf8' },
                  { value: 'camoufox', label: 'Camoufox (FF)', color: '#fb923c' },
                ]}
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">ОС отпечатка</label>
              <CustomSelect
                value={bOs}
                onChange={(v) => setBOs(v as OsType)}
                options={[
                  { value: 'windows', label: 'Windows' },
                  { value: 'macos', label: 'macOS' },
                  { value: 'linux', label: 'Linux' },
                ]}
              />
            </div>
          </div>

          <div className="pt-1">
            <ToggleSwitch
              checked={bAssignProxies}
              onChange={setBAssignProxies}
              label="Автоматически раздать свободные прокси из пула"
            />
          </div>

          {tags.length > 0 && (
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Присвоить теги</label>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => {
                  const active = bTagIds.includes(t.id);
                  return (
                    <button
                      type="button"
                      key={t.id}
                      onClick={() =>
                        setBTagIds((prev) =>
                          active ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs border cursor-pointer ${
                        active
                          ? 'bg-indigo-600/30 border-indigo-500 text-indigo-200'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                      }`}
                    >
                      {t.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </form>
      </ModalDialog>

      {/* Cookies Import / Export Modal */}
      <ModalDialog
        open={cookieModal.open}
        onClose={() => setCookieModal((prev) => ({ ...prev, open: false }))}
        title={`Cookies: ${cookieModal.profile?.name || ''}`}
        maxWidthClass="w-[620px]"
        footer={
          cookieModal.tab === 'import' ? (
            <>
              <button
                type="button"
                onClick={() => setCookieModal((prev) => ({ ...prev, open: false }))}
                className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm cursor-pointer"
              >
                Закрыть
              </button>
              <button
                type="button"
                disabled={!cookieModal.importText.trim() || !cookieModal.profile}
                onClick={async () => {
                  if (!cookieModal.profile) return;
                  try {
                    const res = await window.antyApi.profiles.importCookies(
                      cookieModal.profile.id,
                      cookieModal.importText
                    );
                    onNotify(
                      `Импортировано cookies: ${res.count} (${res.format.toUpperCase()})` +
                        (res.appliedLive
                          ? ' — применено сразу в открытый браузер'
                          : ' — применятся при следующем запуске')
                    );
                    setCookieModal((prev) => ({ ...prev, open: false }));
                  } catch (err: any) {
                    onNotify(err?.message || 'Ошибка импорта cookies', 'err');
                  }
                }}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white cursor-pointer disabled:opacity-50"
              >
                Импортировать Cookies
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(cookieModal.exportText || '[]');
                  onNotify('Cookies JSON скопированы в буфер обмена');
                }}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white cursor-pointer"
              >
                <Copy className="w-4 h-4" />
                Копировать JSON
              </button>
            </>
          )
        }
      >
        <div className="space-y-3">
          <div className="flex gap-1 p-1 rounded-xl bg-zinc-950 border border-zinc-800">
            <button
              type="button"
              onClick={() => setCookieModal((prev) => ({ ...prev, tab: 'import' }))}
              className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                cookieModal.tab === 'import'
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Импорт (JSON / Netscape .txt)
            </button>
            <button
              type="button"
              onClick={() => setCookieModal((prev) => ({ ...prev, tab: 'export' }))}
              className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                cookieModal.tab === 'export'
                  ? 'bg-indigo-600 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Экспорт (JSON)
            </button>
          </div>

          {cookieModal.tab === 'import' ? (
            <div className="space-y-2">
              <p className="text-xs text-zinc-400">
                Вставь cookies в формате JSON (Dolphin Anty / Cookie-Editor) или Netscape .txt. Если профиль открыт (Chromium), куки зальются сразу в живой браузер.
              </p>
              <textarea
                rows={10}
                value={cookieModal.importText}
                onChange={(e) =>
                  setCookieModal((prev) => ({ ...prev, importText: e.target.value }))
                }
                placeholder='[{"name":"session_id","value":"abc","domain":".example.com","path":"/"}]'
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-zinc-400">
                {cookieModal.loading
                  ? 'Читаем cookies профиля...'
                  : 'Актуальные cookies профиля в формате JSON:'}
              </p>
              <pre className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-300 max-h-72 overflow-auto whitespace-pre-wrap">
                {cookieModal.exportText || '[]'}
              </pre>
            </div>
          )}
        </div>
      </ModalDialog>

      {/* Logs Modal */}
      <ModalDialog
        open={logModal.open}
        onClose={() => setLogModal({ open: false, name: '', content: '' })}
        title={`Лог профиля: ${logModal.name}`}
        maxWidthClass="w-[680px]"
      >
        <pre className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-300 whitespace-pre-wrap">
          {logModal.content}
        </pre>
      </ModalDialog>

      {/* Cookie Robot Warmup Modal */}
      <ModalDialog
        open={robotModal.open}
        onClose={() => setRobotModal((prev) => ({ ...prev, open: false }))}
        title={`Cookie Robot — прогрев (${robotModal.profileIds.length} профилей)`}
        maxWidthClass="w-[540px]"
        footer={
          <>
            <button
              type="button"
              onClick={() => setRobotModal((prev) => ({ ...prev, open: false }))}
              className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const urls = robotModal.urlsText
                    .split(/\r?\n/)
                    .map((u) => u.trim())
                    .filter(Boolean);
                  await window.antyApi.robot.start({
                    profileIds: robotModal.profileIds,
                    urls,
                    headless: robotModal.headless,
                    minDwellSec: robotModal.minDwellSec,
                    maxDwellSec: robotModal.maxDwellSec,
                    shuffle: true,
                    concurrency: 3,
                  });
                  onNotify(`Cookie Robot запущен для ${robotModal.profileIds.length} профилей`);
                  setRobotModal((prev) => ({ ...prev, open: false }));
                  setSelectedIds(new Set());
                } catch (err: any) {
                  onNotify(err?.message || 'Ошибка запуска Cookie Robot', 'err');
                }
              }}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white cursor-pointer"
            >
              <Bot className="w-4 h-4" />
              Запустить прогрев
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() =>
                setRobotModal((prev) => ({
                  ...prev,
                  urlsText: 'https://wikipedia.org\nhttps://bbc.com\nhttps://reddit.com\nhttps://amazon.com\nhttps://imdb.com',
                }))
              }
              className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 hover:border-indigo-500 text-xs text-zinc-300 cursor-pointer"
            >
              Пресет: Общий
            </button>
            <button
              type="button"
              onClick={() =>
                setRobotModal((prev) => ({
                  ...prev,
                  urlsText: 'https://coinmarketcap.com\nhttps://coingecko.com\nhttps://defillama.com\nhttps://etherscan.io\nhttps://github.com',
                }))
              }
              className="px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 hover:border-indigo-500 text-xs text-zinc-300 cursor-pointer"
            >
              Пресет: Крипто / Dev
            </button>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Сайты для нагуливания кук (по 1 на строку)</label>
            <textarea
              rows={6}
              value={robotModal.urlsText}
              onChange={(e) => setRobotModal((prev) => ({ ...prev, urlsText: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Мин. секунд на сайте</label>
              <input
                type="number"
                min={2}
                max={60}
                value={robotModal.minDwellSec}
                onChange={(e) =>
                  setRobotModal((prev) => ({ ...prev, minDwellSec: Number(e.target.value) }))
                }
                className="w-full px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Макс. секунд на сайте</label>
              <input
                type="number"
                min={3}
                max={120}
                value={robotModal.maxDwellSec}
                onChange={(e) =>
                  setRobotModal((prev) => ({ ...prev, maxDwellSec: Number(e.target.value) }))
                }
                className="w-full px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm"
              />
            </div>
          </div>

          <ToggleSwitch
            checked={robotModal.headless}
            onChange={(v) => setRobotModal((prev) => ({ ...prev, headless: v }))}
            label="Фоновый режим (Headless, без открытия окон)"
          />
        </div>
      </ModalDialog>

      {/* Custom Dark Delete Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(confirmState?.open)}
        title={confirmState?.title || ''}
        description={confirmState?.description}
        confirmLabel="Удалить"
        onCancel={() => setConfirmState(null)}
        onConfirm={async () => {
          if (confirmState) await confirmState.onConfirm();
        }}
      />
    </div>
  );
}

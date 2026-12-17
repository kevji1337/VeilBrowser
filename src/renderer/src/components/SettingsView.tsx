import React, { useState } from 'react';
import { Database, FolderOpen, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { AccountStatus, SystemHealth, Tag } from '@shared/types';

interface Props {
  tags: Tag[];
  statuses: AccountStatus[];
  health: SystemHealth | null;
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export function SettingsView({ tags, statuses, health, onRefresh, onNotify }: Props) {
  const [newTag, setNewTag] = useState('');
  const [newTagColor, setNewTagColor] = useState('#6366f1');
  const [newStatus, setNewStatus] = useState('');
  const [newStatusColor, setNewStatusColor] = useState('#10b981');

  return (
    <div className="flex-1 overflow-auto p-6 space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Tags manager */}
        <section className="p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-4">
          <h2 className="text-sm font-semibold">Теги / Группы профилей</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newTag.trim()) return;
              try {
                await window.antyApi.tags.create(newTag.trim(), newTagColor);
                setNewTag('');
                onNotify('Тег добавлен');
                onRefresh();
              } catch (err: any) {
                onNotify(err?.message || 'Ошибка создания тега', 'err');
              }
            }}
            className="flex gap-2"
          >
            <input
              type="color"
              value={newTagColor}
              onChange={(e) => setNewTagColor(e.target.value)}
              className="w-9 h-9 rounded bg-zinc-950 border border-zinc-800 cursor-pointer"
            />
            <input
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
              placeholder="Новый тег (например: Crypto, Парсинг)"
              className="flex-1 px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Добавить
            </button>
          </form>

          <div className="flex flex-wrap gap-2">
            {tags.map((t) => (
              <span
                key={t.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border"
                style={{
                  backgroundColor: `${t.color}20`,
                  borderColor: `${t.color}55`,
                  color: t.color,
                }}
              >
                {t.name}
                <button
                  onClick={async () => {
                    await window.antyApi.tags.delete(t.id);
                    onRefresh();
                  }}
                  className="hover:opacity-70 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </span>
            ))}
            {tags.length === 0 && <span className="text-xs text-zinc-500">Тегов пока нет</span>}
          </div>
        </section>

        {/* Account statuses */}
        <section className="p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-4">
          <h2 className="text-sm font-semibold">Статусы аккаунтов</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newStatus.trim()) return;
              try {
                await window.antyApi.statuses.create(newStatus.trim(), newStatusColor);
                setNewStatus('');
                onNotify('Статус добавлен');
                onRefresh();
              } catch (err: any) {
                onNotify(err?.message || 'Ошибка создания статуса', 'err');
              }
            }}
            className="flex gap-2"
          >
            <input
              type="color"
              value={newStatusColor}
              onChange={(e) => setNewStatusColor(e.target.value)}
              className="w-9 h-9 rounded bg-zinc-950 border border-zinc-800 cursor-pointer"
            />
            <input
              value={newStatus}
              onChange={(e) => setNewStatus(e.target.value)}
              placeholder="Новый статус (например: Фарм)"
              className="flex-1 px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Добавить
            </button>
          </form>

          <div className="flex flex-wrap gap-2">
            {statuses.map((s) => (
              <span
                key={s.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border"
                style={{
                  backgroundColor: `${s.color}20`,
                  borderColor: `${s.color}55`,
                  color: s.color,
                }}
              >
                {s.name}
                <button
                  onClick={async () => {
                    await window.antyApi.statuses.delete(s.id);
                    onRefresh();
                  }}
                  className="hover:opacity-70 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        </section>
      </div>

      {/* System & Backups */}
      <section className="p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800 space-y-4">
        <h2 className="text-sm font-semibold">Система, бэкапы и локальный API для ботов</h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
            <div className="text-zinc-500">Папка данных</div>
            <div className="font-mono text-zinc-200 mt-1 break-all">{health?.dataDir || '...'}</div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
            <div className="text-zinc-500">Локальный HTTP API (для будущих ботов)</div>
            <div className="font-mono text-emerald-400 mt-1">
              http://127.0.0.1:{health?.apiPort ?? 3456}/api/profiles
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={async () => {
              try {
                const file = await window.antyApi.system.backupDb();
                onNotify(`Бэкап базы сохранён: ${file}`);
              } catch (err: any) {
                onNotify(err?.message || 'Ошибка бэкапа', 'err');
              }
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white cursor-pointer"
          >
            <Database className="w-4 h-4" />
            Сделать бэкап базы (SQLite)
          </button>

          <button
            onClick={async () => {
              const res = await window.antyApi.system.reconcile();
              onNotify(`Проверка завершена. Восстановлено зависших: ${res.recovered}`);
              onRefresh();
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Сбросить зависшие процессы
          </button>

          <button
            onClick={() => window.antyApi.system.openFolder('backups')}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            Папка бэкапов
          </button>

          <button
            onClick={() => window.antyApi.system.openFolder('data')}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            Папка data/
          </button>
        </div>
      </section>
    </div>
  );
}

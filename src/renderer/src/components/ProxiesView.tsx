import React, { useState } from 'react';
import { Activity, Globe, Link2, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { ProxyProtocol, ProxyRecord, ProxyRotationMode } from '@shared/types';
import { CustomSelect, ModalDialog } from './ui';

interface Props {
  proxies: ProxyRecord[];
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export function ProxiesView({ proxies, onRefresh, onNotify }: Props) {
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkProto, setBulkProto] = useState<ProxyProtocol>('http');
  const [bulkRotation, setBulkRotation] = useState<ProxyRotationMode>('sticky');
  const [checkingIds, setCheckingIds] = useState<Set<string>>(new Set());
  const [rotatingIds, setRotatingIds] = useState<Set<string>>(new Set());
  const [ipUrlModal, setIpUrlModal] = useState<{ open: boolean; proxy?: ProxyRecord; url: string }>({
    open: false,
    url: '',
  });

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await window.antyApi.proxies.bulkImport(bulkText, bulkProto, bulkRotation);
      onNotify(
        `Добавлено прокси: ${res.created.length} — запущена автопроверка...` +
          (res.failedLines.length ? ` (пропущено строк: ${res.failedLines.length})` : '')
      );
      setBulkText('');
      setBulkOpen(false);
      onRefresh();
    } catch (err: any) {
      onNotify(err?.message || 'Ошибка импорта прокси', 'err');
    }
  };

  const checkOne = async (id: string) => {
    setCheckingIds((prev) => new Set(prev).add(id));
    try {
      await window.antyApi.proxies.check(id);
      onRefresh();
    } catch (err: any) {
      onNotify(err?.message || 'Ошибка проверки', 'err');
    } finally {
      setCheckingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const checkAll = async () => {
    setCheckingIds(new Set(proxies.map((p) => p.id)));
    try {
      await window.antyApi.proxies.checkAll();
      onNotify('Проверка всех прокси завершена');
      onRefresh();
    } catch (err: any) {
      onNotify(err?.message || 'Ошибка проверки прокси', 'err');
    } finally {
      setCheckingIds(new Set());
    }
  };

  return (
    <div className="flex flex-col h-full">
      <header className="px-5 py-3.5 border-b border-zinc-800/80 flex items-center justify-between">
        <div>
          <h1 className="text-base font-semibold">Пул прокси (HTTP / HTTPS / SOCKS5)</h1>
          <p className="text-xs text-zinc-400">
            Авторизация по логину и паролю работает автоматически через локальный туннель — без окон в браузере
          </p>
        </div>
        <div className="flex items-center gap-2">
          {proxies.length > 0 && (
            <button
              onClick={checkAll}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-sm cursor-pointer"
            >
              <Activity className="w-4 h-4 text-emerald-400" />
              Проверить все
            </button>
          )}
          <button
            onClick={() => setBulkOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Импорт списком
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-auto">
        {proxies.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-zinc-500 gap-3">
            <Globe className="w-10 h-10 opacity-40" />
            <div className="text-sm">Список прокси пуст — нажми «Импорт списком»</div>
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-sm">
            <thead className="sticky top-0 bg-zinc-950 border-b border-zinc-800 text-xs uppercase text-zinc-400">
              <tr>
                <th className="py-2.5 pl-5 px-3">Протокол / Адрес</th>
                <th className="py-2.5 px-3">Тип</th>
                <th className="py-2.5 px-3">Статус</th>
                <th className="py-2.5 px-3">Выходной IP / Гео</th>
                <th className="py-2.5 px-3">Профили</th>
                <th className="py-2.5 pr-5 pl-3 text-right">Действия</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60">
              {proxies.map((px) => {
                const checking = checkingIds.has(px.id);
                return (
                  <tr key={px.id} className="hover:bg-zinc-900/50">
                    <td className="py-2.5 pl-5 px-3 font-mono text-xs">
                      <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 mr-2 uppercase">
                        {px.protocol}
                      </span>
                      {px.host}:{px.port}
                      {px.username && <span className="text-zinc-500 ml-2">({px.username})</span>}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-zinc-400">{px.rotationMode}</td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                          px.status === 'ok'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : px.status === 'dead'
                            ? 'bg-red-500/15 text-red-300'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {checking
                          ? 'Проверка...'
                          : px.status === 'ok'
                          ? `OK · ${px.latencyMs ?? 0}мс`
                          : px.status === 'dead'
                          ? 'Недоступен'
                          : 'Не проверен'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-xs text-zinc-300">
                      {px.lastExitIp ? (
                        <>
                          <span className="font-mono">{px.lastExitIp}</span>
                          {px.lastCountry && (
                            <span className="text-zinc-400 ml-1.5">
                              {px.lastCountry}
                              {px.lastCity ? `, ${px.lastCity}` : ''}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-zinc-500">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-zinc-400">{px.profileCount ?? 0}</td>
                    <td className="py-2.5 pr-5 pl-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {px.changeIpUrl && (
                          <button
                            disabled={rotatingIds.has(px.id)}
                            onClick={async () => {
                              setRotatingIds((prev) => new Set(prev).add(px.id));
                              try {
                                const updated = await window.antyApi.proxies.rotateIp(px.id);
                                onNotify(
                                  `IP сменён: ${updated.lastExitIp || 'обновлён'} (${updated.lastCountry || '—'})`
                                );
                                onRefresh();
                              } catch (err: any) {
                                onNotify(err?.message || 'Ошибка смены IP', 'err');
                              } finally {
                                setRotatingIds((prev) => {
                                  const next = new Set(prev);
                                  next.delete(px.id);
                                  return next;
                                });
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/35 text-xs text-indigo-200 cursor-pointer disabled:opacity-50"
                            title="Сменить IP по ссылке"
                          >
                            <RefreshCw className={`w-3 h-3 ${rotatingIds.has(px.id) ? 'animate-spin' : ''}`} />
                            IP
                          </button>
                        )}
                        <button
                          onClick={() =>
                            setIpUrlModal({
                              open: true,
                              proxy: px,
                              url: px.changeIpUrl || '',
                            })
                          }
                          className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 cursor-pointer"
                          title="Настроить ссылку смены IP (change_ip_url)"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          disabled={checking}
                          onClick={() => checkOne(px.id)}
                          className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-xs cursor-pointer disabled:opacity-50"
                        >
                          Проверить
                        </button>
                        <button
                          onClick={async () => {
                            await window.antyApi.proxies.delete(px.id);
                            onNotify('Прокси удалён');
                            onRefresh();
                          }}
                          className="p-1.5 rounded hover:bg-red-500/15 text-zinc-400 hover:text-red-400 cursor-pointer"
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

      {/* Bulk import modal */}
      <ModalDialog
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="Массовый импорт прокси"
        maxWidthClass="w-[520px]"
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
              form="veil-proxy-bulk-form"
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Импортировать
            </button>
          </>
        }
      >
        <form id="veil-proxy-bulk-form" onSubmit={handleBulkImport} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Протокол по умолчанию</label>
              <CustomSelect
                value={bulkProto}
                onChange={(v) => setBulkProto(v as ProxyProtocol)}
                options={[
                  { value: 'http', label: 'HTTP / HTTPS' },
                  { value: 'socks5', label: 'SOCKS5' },
                ]}
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Режим ротации</label>
              <CustomSelect
                value={bulkRotation}
                onChange={(v) => setBulkRotation(v as ProxyRotationMode)}
                options={[
                  { value: 'sticky', label: 'Sticky (постоянный IP)' },
                  { value: 'rotating', label: 'Rotating (ротация IP)' },
                ]}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              Список прокси (по одному на строку)
            </label>
            <textarea
              required
              autoFocus
              rows={7}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={`http://user:pass@1.2.3.4:8080\nsocks5://user:pass@5.6.7.8:1080\n9.10.11.12:8000:login:password`}
              className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono focus:outline-none focus:border-indigo-500"
            />
          </div>
        </form>
      </ModalDialog>

      {/* Change IP URL Modal */}
      <ModalDialog
        open={ipUrlModal.open}
        onClose={() => setIpUrlModal({ open: false, url: '' })}
        title={`Ссылка смены IP: ${ipUrlModal.proxy?.host || ''}`}
        maxWidthClass="w-[480px]"
        footer={
          <>
            <button
              type="button"
              onClick={() => setIpUrlModal({ open: false, url: '' })}
              className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!ipUrlModal.proxy) return;
                await window.antyApi.proxies.updateChangeIpUrl(
                  ipUrlModal.proxy.id,
                  ipUrlModal.url.trim() || null
                );
                onNotify('Ссылка смены IP сохранена');
                setIpUrlModal({ open: false, url: '' });
                onRefresh();
              }}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white cursor-pointer"
            >
              Сохранить
            </button>
          </>
        }
      >
        <div className="space-y-2">
          <p className="text-xs text-zinc-400">
            Вставь URL ротации IP от провайдера мобильных/резидентских прокси — в таблице появится кнопка смены IP в 1 клик.
          </p>
          <input
            autoFocus
            value={ipUrlModal.url}
            onChange={(e) => setIpUrlModal((prev) => ({ ...prev, url: e.target.value }))}
            placeholder="https://proxy-provider.com/change-ip?key=..."
            className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono focus:outline-none focus:border-indigo-500"
          />
        </div>
      </ModalDialog>
    </div>
  );
}

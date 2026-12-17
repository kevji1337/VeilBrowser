import React from 'react';
import { FolderOpen, Puzzle, RefreshCw } from 'lucide-react';
import type { ExtensionRecord } from '@shared/types';
import { ToggleSwitch } from './ui';

interface Props {
  extensions: ExtensionRecord[];
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export function ExtensionsView({ extensions, onRefresh, onNotify }: Props) {
  return (
    <div className="flex flex-col h-full">
      <header className="px-5 py-3.5 border-b border-zinc-800/80 flex items-center justify-between">
        <div>
          <h1 className="text-base font-semibold">Расширения Chromium (MetaMask, Phantom и др.)</h1>
          <p className="text-xs text-zinc-400">
            Положи распакованную папку расширения (с файлом <code className="text-zinc-300">manifest.json</code>) в папку расширений и нажми «Обновить»
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => window.antyApi.system.openFolder('extensions')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            Открыть папку расширений
          </button>
          <button
            onClick={onRefresh}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-sm cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Сканировать
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-auto p-5">
        {extensions.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-zinc-500 gap-3 text-center max-w-md mx-auto">
            <Puzzle className="w-10 h-10 opacity-40" />
            <div className="text-sm text-zinc-300">Пока нет добавленных расширений</div>
            <div className="text-xs text-zinc-500">
              Нажми «Открыть папку расширений» и скопируй туда распакованное расширение (например, папку с MetaMask, где внутри лежит manifest.json). Затем его можно включить сразу для всех профилей или выбирать точечно.
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {extensions.map((ext) => (
              <div
                key={ext.id}
                className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sm text-zinc-100">{ext.name}</span>
                    <span className="text-[11px] font-mono text-zinc-400">v{ext.version}</span>
                  </div>
                  <div className="text-xs text-zinc-500 mt-1 font-mono">{ext.folderName}</div>
                  {ext.description && (
                    <p className="text-xs text-zinc-400 mt-2 line-clamp-2">{ext.description}</p>
                  )}
                </div>

                <div className="pt-2 border-t border-zinc-800">
                  <ToggleSwitch
                    checked={ext.enabledForAll}
                    label="Подключать ко всем Chromium"
                    onChange={async (checked) => {
                      await window.antyApi.extensions.setEnabledForAll(ext.id, checked);
                      onNotify(`Настройка для "${ext.name}" обновлена`);
                      onRefresh();
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

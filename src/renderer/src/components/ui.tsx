import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, Trash2, X } from 'lucide-react';

export function CustomCheckbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2 group cursor-pointer focus:outline-none"
    >
      <span
        className={`w-4 h-4 rounded-[5px] flex items-center justify-center border transition-all duration-150 ${
          checked
            ? 'bg-indigo-600 border-indigo-500 shadow-sm shadow-indigo-500/40'
            : 'bg-zinc-900 border-zinc-700 group-hover:border-zinc-500'
        }`}
      >
        {checked && <Check className="w-3 h-3 text-white stroke-[3]" />}
      </span>
      {label && <span className="text-sm text-zinc-300 group-hover:text-zinc-100">{label}</span>}
    </button>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center justify-between gap-3 group cursor-pointer focus:outline-none"
    >
      {label && <span className="text-xs text-zinc-300 group-hover:text-zinc-100">{label}</span>}
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 ${
          checked
            ? 'bg-indigo-600 border-indigo-500'
            : 'bg-zinc-800 border-zinc-700 group-hover:border-zinc-600'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform duration-150 ${
            checked ? 'translate-x-4' : 'translate-x-0.5'
          }`}
        />
      </span>
    </button>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  sublabel?: string;
  color?: string;
}

export function CustomSelect({
  value,
  onChange,
  options,
  placeholder = 'Выбрать...',
  compact = false,
  className = '',
}: {
  value: string;
  onChange: (val: string) => void;
  options: SelectOption[];
  placeholder?: string;
  compact?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = options.find((o) => o.value === value);

  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        style={
          compact && current?.color
            ? { borderColor: `${current.color}55`, backgroundColor: `${current.color}14` }
            : undefined
        }
        className={`w-full flex items-center justify-between gap-2 rounded-lg border transition-colors cursor-pointer text-left ${
          compact
            ? 'px-2.5 py-1 text-xs font-medium bg-zinc-900/90 border-zinc-800 hover:border-zinc-700'
            : 'px-3 py-2 text-sm bg-zinc-950 border-zinc-800 hover:border-zinc-700 focus:border-indigo-500'
        } ${open ? 'border-indigo-500/80 ring-1 ring-indigo-500/30' : ''}`}
      >
        <span className="flex items-center gap-2 truncate">
          {current?.color && (
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: current.color }}
            />
          )}
          <span
            className="truncate"
            style={compact && current?.color ? { color: current.color } : undefined}
          >
            {current ? current.label : <span className="text-zinc-500">{placeholder}</span>}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-zinc-400 transition-transform duration-150 ${
            open ? 'rotate-180 text-indigo-400' : ''
          }`}
        />
      </button>

      {open && (
        <div className="absolute z-50 mt-1.5 min-w-full w-max max-w-xs max-h-60 overflow-auto rounded-xl bg-zinc-900 border border-zinc-700/80 shadow-2xl shadow-black/60 p-1">
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                  compact ? 'text-xs' : 'text-sm'
                } ${
                  active
                    ? 'bg-indigo-600/20 text-indigo-200'
                    : 'text-zinc-200 hover:bg-zinc-800/90'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  {opt.color && (
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: opt.color }}
                    />
                  )}
                  <span className="truncate">
                    <span>{opt.label}</span>
                    {opt.sublabel && (
                      <span className="ml-1.5 text-[11px] text-zinc-500">{opt.sublabel}</span>
                    )}
                  </span>
                </span>
                {active && <Check className="w-3.5 h-3.5 text-indigo-400 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ModalDialog({
  open,
  onClose,
  title,
  maxWidthClass = 'w-[560px]',
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  maxWidthClass?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as any)}
      onClose={() => {
        if (ref.current) ref.current.returnValue = '';
        onClose();
      }}
      className={`veil-dialog ${maxWidthClass}`}
    >
      <div className="flex flex-col max-h-[min(88dvh,800px)] w-full rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl shadow-black/70 overflow-hidden">
        {/* Sticky header */}
        <div className="shrink-0 flex items-center justify-between px-5 py-3.5 border-b border-zinc-800/80 bg-zinc-900/95">
          <h1 id={titleId} className="text-base font-semibold text-zinc-100">
            {title}
          </h1>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable body — adapts cleanly to any window height */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">{children}</div>

        {/* Sticky footer */}
        {footer && (
          <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-3 border-t border-zinc-800/80 bg-zinc-900/95">
            {footer}
          </div>
        )}
      </div>
    </dialog>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Удалить',
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as any)}
      onClose={() => {
        if (ref.current) ref.current.returnValue = '';
        onCancel();
      }}
      className="veil-dialog w-[420px]"
    >
      <div className="w-full rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl shadow-black/80 overflow-hidden">
        <div className="p-5 flex gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5 text-red-400" />
          </div>
          <div className="min-w-0">
            <h1 id={titleId} className="text-sm font-semibold text-zinc-100">
              {title}
            </h1>
            {description && (
              <p className="text-xs text-zinc-400 mt-1 leading-relaxed">{description}</p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-zinc-800/80 bg-zinc-950/50">
          <button
            type="button"
            autoFocus
            disabled={busy}
            onClick={onCancel}
            className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 transition-colors cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-medium text-white shadow-lg shadow-red-600/20 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {busy ? 'Удаление...' : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}

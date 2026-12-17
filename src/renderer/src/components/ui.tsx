import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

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

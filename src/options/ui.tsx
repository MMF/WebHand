import { useState, type ReactNode } from 'react';

const control =
  'rounded-lg border border-zinc-300 bg-white px-3 py-1.5 shadow-xs transition-colors hover:border-zinc-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:border-zinc-600';
export const input = `w-full ${control}`;

const base = 'shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 disabled:opacity-40';
export const btn = {
  primary: `${base} bg-indigo-600 text-white shadow-xs hover:bg-indigo-500`,
  secondary: `${base} border border-zinc-300 bg-white shadow-xs hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800`,
  ghost: `${base} text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800`,
  accent: `${base} text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950`,
  /** Deletes a lot at once. */
  dangerSolid: `${base} bg-red-600 text-white shadow-xs hover:bg-red-500 focus-visible:outline-red-500`,
  danger: `${base} text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950`,
};

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-zinc-500 dark:text-zinc-400">{hint}</span>}
    </label>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/50">
      {title && <h2 className="mb-4 font-semibold">{title}</h2>}
      {children}
    </section>
  );
}

/** Rows of settings with a line between them. */
export function Rows({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-zinc-200 *:py-4 *:first:pt-0 *:last:pb-0 dark:divide-zinc-800">{children}</div>;
}

/** One setting: name and hint on the left, its control on the right. */
export function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-6">
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-zinc-500 dark:text-zinc-400">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

/** On/off setting. A real checkbox, drawn as a switch (.switch in tailwind.css). */
export function SwitchRow({ label, hint, checked, onChange }: { label: string; hint?: ReactNode; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <Row label={label} hint={hint}>
      <input type="checkbox" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </Row>
  );
}

export function SelectRow({ label, hint, value, disabled, onChange, children }: { label: string; hint?: string; value: string; disabled?: boolean; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <Row label={label} hint={hint}>
      <select className={`w-44 shrink-0 ${control}`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </Row>
  );
}

export function NumberRow({ label, hint, value, min, max, step, onChange }: { label: string; hint?: string; value: number; min: number; max: number; step: number; onChange: (n: number) => void }) {
  // What is being typed: out-of-range text is left alone until the field loses focus.
  const [text, setText] = useState<string | null>(null);
  return (
    <Row label={label} hint={hint}>
      <input
        className={`w-32 shrink-0 ${control}`}
        type="number"
        value={text ?? value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          setText(e.target.value);
          const n = e.target.valueAsNumber;
          if (n >= min && n <= max) onChange(n);
        }}
        onBlur={(e) => {
          const n = e.target.valueAsNumber;
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
          setText(null);
        }}
      />
    </Row>
  );
}

import type { ReactNode } from 'react';

export const input =
  'w-full rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900';

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}

export function Card({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 rounded-xl border border-zinc-200 p-5 dark:border-zinc-800">
      <h2 className="mb-4 text-[15px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

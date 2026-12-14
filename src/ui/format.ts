import type { ModelInfo } from '../providers/types';

export function formatBytes(n: number | undefined): string {
  if (!n) return '';
  const gb = n / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`;
}

export function modelLabel(m: ModelInfo): string {
  return [m.id, m.parameterSize].filter(Boolean).join(' · ');
}

export const newId = (): string => crypto.randomUUID();

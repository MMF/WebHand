/** Per-site permission modes. New sites default to "Ask before acting". */
export type SiteMode = 'ask' | 'auto' | 'blocked';
export const DEFAULT_SITE_MODE: SiteMode = 'ask';
export const SITE_MODE_LABELS: Record<SiteMode, string> = {
  ask: 'Ask before acting',
  auto: 'Act without asking',
  blocked: 'Blocked',
};

const KEY = 'sitePermissions';
export type SiteModes = Record<string, SiteMode>;

/** Permission key for a URL: its hostname (http/https only). */
export function siteKey(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Exact host first, then parent domains: an entry for "sharepoint.com" covers "x.sharepoint.com". */
export function modeFor(modes: SiteModes, url: string | undefined): SiteMode {
  const host = siteKey(url);
  if (!host) return DEFAULT_SITE_MODE;
  const labels = host.split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const m = modes[labels.slice(i).join('.')];
    if (m) return m;
  }
  return DEFAULT_SITE_MODE;
}

export async function getSiteModes(): Promise<SiteModes> {
  return ((await chrome.storage.local.get(KEY))[KEY] as SiteModes | undefined) ?? {};
}

export async function getSiteMode(url: string | undefined): Promise<SiteMode> {
  return modeFor(await getSiteModes(), url);
}

export async function setSiteMode(host: string, mode: SiteMode | null): Promise<void> {
  const modes = await getSiteModes();
  if (mode === null) delete modes[host];
  else modes[host] = mode;
  await chrome.storage.local.set({ [KEY]: modes });
}

export function onSiteModesChanged(cb: (m: SiteModes) => void): () => void {
  const l = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[KEY]) cb((changes[KEY].newValue as SiteModes | undefined) ?? {});
  };
  chrome.storage.onChanged.addListener(l);
  return () => chrome.storage.onChanged.removeListener(l);
}

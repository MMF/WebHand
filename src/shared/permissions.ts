/**
 * Per-site permission modes. New sites default to "Ask before acting". The list in settings
 * holds only sites the user added there; the panel's chip sets a mode until Chrome closes.
 */
export type SiteMode = 'ask' | 'auto' | 'blocked';
export const DEFAULT_SITE_MODE: SiteMode = 'ask';
export const SITE_MODE_LABELS: Record<SiteMode, string> = {
  ask: 'Ask before acting',
  auto: 'Act without asking',
  blocked: 'Blocked',
};

const KEY = 'sitePermissions';
/** Session storage: modes picked with the panel's chip. */
const NOW_KEY = 'sitePermissions/now';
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

/** The user's list. */
export async function getSiteModes(): Promise<SiteModes> {
  return ((await chrome.storage.local.get(KEY))[KEY] as SiteModes | undefined) ?? {};
}

const getModesForNow = async (): Promise<SiteModes> => ((await chrome.storage.session.get(NOW_KEY))[NOW_KEY] as SiteModes | undefined) ?? {};

/** What applies now: the list, with the chip's choices on top. */
export async function getActiveModes(): Promise<SiteModes> {
  const [list, now] = await Promise.all([getSiteModes(), getModesForNow()]);
  return { ...list, ...now };
}

export async function getSiteMode(url: string | undefined): Promise<SiteMode> {
  return modeFor(await getActiveModes(), url);
}

/** Add, change or remove (null) a site in the list. It replaces a choice made with the chip. */
export async function setSiteMode(host: string, mode: SiteMode | null): Promise<void> {
  const [modes, now] = await Promise.all([getSiteModes(), getModesForNow()]);
  if (mode === null) delete modes[host];
  else modes[host] = mode;
  if (now[host]) {
    delete now[host];
    await chrome.storage.session.set({ [NOW_KEY]: now });
  }
  await chrome.storage.local.set({ [KEY]: modes });
}

/** The panel's chip: changes a listed site in the list, any other only until Chrome closes. */
export async function setSiteModeForNow(host: string, mode: SiteMode): Promise<void> {
  if ((await getSiteModes())[host]) return setSiteMode(host, mode);
  await chrome.storage.session.set({ [NOW_KEY]: { ...(await getModesForNow()), [host]: mode } });
}

/** The list or a chip choice changed. */
export function onSiteModesChanged(cb: () => void): () => void {
  const l = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if ((area === 'local' && changes[KEY]) || (area === 'session' && changes[NOW_KEY])) cb();
  };
  chrome.storage.onChanged.addListener(l);
  return () => chrome.storage.onChanged.removeListener(l);
}

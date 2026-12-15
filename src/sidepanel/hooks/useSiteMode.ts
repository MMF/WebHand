import { useEffect, useState } from 'react';
import { getActiveModes, modeFor, onSiteModesChanged, setSiteModeForNow, siteKey, type SiteMode, type SiteModes } from '../../shared/permissions';

/** Permission mode for the target tab's site, live-updated. */
export function useSiteMode(url: string | undefined) {
  const [modes, setModes] = useState<SiteModes>({});
  useEffect(() => {
    const load = () => void getActiveModes().then(setModes);
    load();
    return onSiteModesChanged(load);
  }, []);
  const host = siteKey(url);
  return {
    host,
    mode: modeFor(modes, url),
    setMode: (m: SiteMode) => {
      if (host) void setSiteModeForNow(host, m);
    },
  };
}

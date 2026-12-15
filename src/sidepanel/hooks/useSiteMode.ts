import { useEffect, useState } from 'react';
import { getSiteModes, modeFor, onSiteModesChanged, setSiteMode, siteKey, type SiteMode, type SiteModes } from '../../shared/permissions';

/** Permission mode for the target tab's site, live-updated. */
export function useSiteMode(url: string | undefined) {
  const [modes, setModes] = useState<SiteModes>({});
  useEffect(() => {
    void getSiteModes().then(setModes);
    return onSiteModesChanged(setModes);
  }, []);
  const host = siteKey(url);
  return {
    host,
    mode: modeFor(modes, url),
    setMode: (m: SiteMode) => {
      if (host) void setSiteMode(host, m);
    },
  };
}

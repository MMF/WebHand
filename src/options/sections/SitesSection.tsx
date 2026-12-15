import { useEffect, useState } from 'react';
import { getSiteModes, onSiteModesChanged, SITE_MODE_LABELS, setSiteMode, type SiteMode, type SiteModes } from '../../shared/permissions';
import { btn, input } from '../ui';

/** Per-site permissions (saved immediately, independent of the Save button). */
export function SitesSection() {
  const [modes, setModes] = useState<SiteModes>({});
  const [host, setHost] = useState('');
  const [mode, setMode] = useState<SiteMode>('blocked');
  useEffect(() => {
    const load = () => void getSiteModes().then(setModes);
    load();
    return onSiteModesChanged(load);
  }, []);
  const entries = Object.entries(modes).sort(([a], [b]) => a.localeCompare(b));

  const add = () => {
    const h = host.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!h) return;
    void setSiteMode(h, mode);
    setHost('');
  };

  return (
    <div className="space-y-3">
      <p className="text-zinc-500">
        New sites start in <b>Ask before acting</b>: reading and opening things never asks, entering or changing data does. Delete, share, move, sending
        messages, purchases, payments and downloads <b>always</b> ask, in every mode. An entry for <code>example.com</code> also covers its subdomains. Only sites you add here are listed: a mode picked in the side panel lasts until Chrome closes.
      </p>
      {entries.length > 0 && (
        <table className="w-full text-left">
          <tbody>
            {entries.map(([h, m]) => (
              <tr key={h} className="border-t border-zinc-200 dark:border-zinc-800">
                <td className="py-1.5 font-mono">{h}</td>
                <td className="py-1.5">
                  <select aria-label={`Mode for ${h}`} className={input} value={m} onChange={(e) => void setSiteMode(h, e.target.value as SiteMode)}>
                    {(Object.keys(SITE_MODE_LABELS) as SiteMode[]).map((k) => (
                      <option key={k} value={k}>
                        {SITE_MODE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="py-1.5 text-right">
                  <button type="button" className={btn.danger} onClick={() => void setSiteMode(h, null)}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="flex gap-2">
        <input className={input} placeholder="example.com" value={host} onChange={(e) => setHost(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} aria-label="Site" />
        <select className={`${input} w-auto`} value={mode} onChange={(e) => setMode(e.target.value as SiteMode)} aria-label="Mode for new site">
          {(Object.keys(SITE_MODE_LABELS) as SiteMode[]).map((k) => (
            <option key={k} value={k}>
              {SITE_MODE_LABELS[k]}
            </option>
          ))}
        </select>
        <button type="button" className={btn.primary} onClick={add}>
          Add
        </button>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { ClientInfo } from '../types';

export interface KkceBucket {
  avgMs: number | null;
  lossPct: number;
  count: number;
}

export interface KkceNodeSummary {
  monitorId: string;
  name: string;
  target: string;
  measuredAt: string | null;
  cnAvgMs: number | null;
  cnLossPct: number;
  cnCount: number;
  isps: { ct: KkceBucket | null; cu: KkceBucket | null; cm: KkceBucket | null };
  regions: {
    north: KkceBucket | null;
    east: KkceBucket | null;
    south: KkceBucket | null;
    central?: KkceBucket | null;
    southwest?: KkceBucket | null;
    northeast?: KkceBucket | null;
    northwest?: KkceBucket | null;
  };
}

export interface KkceSummaryMap {
  byName: Record<string, KkceNodeSummary>;
  byTarget: Record<string, KkceNodeSummary>;
  updatedAt: string;
}

const REFRESH_MS = 5 * 60 * 1000;

export function resolveKkceSummary(
  client: ClientInfo,
  map: KkceSummaryMap | null,
): KkceNodeSummary | null {
  if (!map) return null;
  const ipv4 = String(client.ipv4 || '').trim();
  if (ipv4 && map.byTarget[ipv4]) return map.byTarget[ipv4];
  const nameKey = String(client.name || '').trim().toLowerCase();
  if (nameKey && map.byName[nameKey]) return map.byName[nameKey];
  if (nameKey.includes('hk') && map.byName['hk-vps']) return map.byName['hk-vps'];
  if (nameKey.includes('hz') && map.byName['hz-vps']) return map.byName['hz-vps'];
  if (nameKey.includes('sg') && map.byName['sg-vps']) return map.byName['sg-vps'];
  if (nameKey.includes('oregon') && map.byName['oregon-vps']) return map.byName['oregon-vps'];
  if (nameKey.includes('iowa') && map.byName['iowa-vps']) return map.byName['iowa-vps'];
  if ((nameKey.includes('sc') || nameKey.includes('south carolina')) && map.byName['sc-vps']) return map.byName['sc-vps'];
  if (nameKey.includes('jp') && map.byName['jp-vps']) return map.byName['jp-vps'];
  return null;
}

export function useKkceSummaries(enabled: boolean): KkceSummaryMap | null {
  const [data, setData] = useState<KkceSummaryMap | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let retryTimer: number | null = null;
    let retryCount = 0;

    const load = () => {
      if (document.hidden) return;
      fetch('/api/kkce-summary')
        .then((res) => (res.ok ? res.json() : null))
        .then((json: KkceSummaryMap | null) => {
          if (!cancelled && json && typeof json === 'object' && json.byName) {
            retryCount = 0;
            setData(json);
          } else if (!cancelled && retryCount < 3) {
            retryCount += 1;
            retryTimer = window.setTimeout(load, 8_000);
          }
        })
        .catch(() => {
          if (!cancelled && retryCount < 3) {
            retryCount += 1;
            retryTimer = window.setTimeout(load, 8_000);
          }
        });
    };

    load();
    const timer = window.setInterval(load, REFRESH_MS);
    window.addEventListener('online', load);
    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      window.clearInterval(timer);
      window.removeEventListener('online', load);
    };
  }, [enabled]);

  return data;
}

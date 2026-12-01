import type { NormalizedPingTask, PingRecord } from './pingChart';

export type LatencyLevel = 'none' | 'good' | 'fair' | 'warn' | 'bad';
export type LossLevel = 'none' | 'good' | 'warn' | 'bad';

export interface PingSummaryBucket {
  avgMs: number | null;
  lossPct: number | null;
  sampleCount: number;
  latencyLevel: LatencyLevel;
  lossLevel: LossLevel;
  label: string;
}

export interface PingTaskCardSummary {
  task: NormalizedPingTask;
  latestMs: number | null;
  lossRate: number | null;
  latencyLevel: LatencyLevel;
  lossLevel: LossLevel;
  buckets: PingSummaryBucket[];
}

export function getLatencyLevel(ms: number | null): LatencyLevel {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return 'none';
  if (ms < 80) return 'good';
  if (ms < 150) return 'fair';
  if (ms < 250) return 'warn';
  return 'bad';
}

export function getLossLevel(lossPct: number | null): LossLevel {
  if (lossPct === null || !Number.isFinite(lossPct) || lossPct < 0) return 'none';
  if (lossPct <= 0) return 'good';
  if (lossPct <= 30) return 'warn';
  return 'bad';
}

export function buildPingTaskCardSummary(
  task: NormalizedPingTask,
  records: PingRecord[],
  bucketCount = 20,
): PingTaskCardSummary {
  const safeCount = Math.max(1, Math.min(32, Math.floor(bucketCount)));
  const sorted = [...records]
    .map((r) => ({ ts: Date.parse(r.time), value: Number(r.value), time: r.time }))
    .filter((r) => Number.isFinite(r.ts) && Number.isFinite(r.value))
    .sort((a, b) => a.ts - b.ts);

  let latestMs: number | null = null;
  let lostTotal = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    const val = sorted[i].value;
    if (val < 0) {
      lostTotal += 1;
    } else {
      latestMs = Math.round(val);
    }
  }

  const lossRate = sorted.length > 0 ? Number(((lostTotal / sorted.length) * 100).toFixed(1)) : null;

  const emptyBucket = (): PingSummaryBucket => ({
    avgMs: null,
    lossPct: null,
    sampleCount: 0,
    latencyLevel: 'none',
    lossLevel: 'none',
    label: '暂无采样',
  });

  if (sorted.length === 0) {
    return {
      task,
      latestMs: null,
      lossRate: null,
      latencyLevel: 'none',
      lossLevel: 'none',
      buckets: Array.from({ length: safeCount }, emptyBucket),
    };
  }

  const buckets: PingSummaryBucket[] = [];
  if (sorted.length <= safeCount) {
    const pad = safeCount - sorted.length;
    for (let i = 0; i < pad; i += 1) buckets.push(emptyBucket());
    for (const item of sorted) {
      const isLost = item.value < 0;
      const avgMs = isLost ? null : Math.round(item.value);
      const lossPct = isLost ? 100 : 0;
      const timeStr = new Date(item.ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
      buckets.push({
        avgMs,
        lossPct,
        sampleCount: 1,
        latencyLevel: getLatencyLevel(avgMs),
        lossLevel: getLossLevel(lossPct),
        label: isLost ? `${timeStr} · 丢包` : `${timeStr} · ${avgMs} ms`,
      });
    }
  } else {
    const chunkSize = sorted.length / safeCount;
    for (let i = 0; i < safeCount; i += 1) {
      const startIdx = Math.floor(i * chunkSize);
      const endIdx = Math.max(startIdx + 1, Math.floor((i + 1) * chunkSize));
      const slice = sorted.slice(startIdx, endIdx);
      let validSum = 0;
      let validCount = 0;
      let lostCount = 0;
      for (const item of slice) {
        if (item.value < 0) lostCount += 1;
        else {
          validSum += item.value;
          validCount += 1;
        }
      }
      const avgMs = validCount > 0 ? Math.round(validSum / validCount) : null;
      const lossPct = slice.length > 0 ? Number(((lostCount / slice.length) * 100).toFixed(1)) : null;
      const timeStr = new Date(slice[slice.length - 1].ts).toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
      });
      buckets.push({
        avgMs,
        lossPct,
        sampleCount: slice.length,
        latencyLevel: getLatencyLevel(avgMs),
        lossLevel: getLossLevel(lossPct),
        label: `${timeStr} · ${avgMs !== null ? `${avgMs} ms` : '无响应'} · 丢包 ${lossPct ?? 0}%`,
      });
    }
  }

  return {
    task,
    latestMs,
    lossRate,
    latencyLevel: getLatencyLevel(latestMs),
    lossLevel: getLossLevel(lossRate),
    buckets,
  };
}

export function getTrafficResetDays(
  trafficResetDay?: number | null,
  expiredAt?: string | number | null,
  nowMs = Date.now(),
): number | null {
  const now = new Date(nowMs);
  let targetDay: number | null = null;
  if (typeof trafficResetDay === 'number' && Number.isInteger(trafficResetDay) && trafficResetDay >= 1 && trafficResetDay <= 31) {
    targetDay = trafficResetDay;
  } else if (expiredAt) {
    const exp = new Date(expiredAt);
    if (Number.isFinite(exp.getTime())) {
      targetDay = exp.getUTCDate();
    }
  }
  if (!targetDay) return null;

  const year = now.getFullYear();
  const month = now.getMonth();
  const daysInThisMonth = new Date(year, month + 1, 0).getDate();
  const clampedThisMonth = Math.min(targetDay, daysInThisMonth);
  let nextReset = new Date(year, month, clampedThisMonth, 23, 59, 59);
  if (nextReset.getTime() <= nowMs) {
    const daysInNextMonth = new Date(year, month + 2, 0).getDate();
    nextReset = new Date(year, month + 1, Math.min(targetDay, daysInNextMonth), 23, 59, 59);
  }
  const diffDays = Math.max(1, Math.ceil((nextReset.getTime() - nowMs) / 86_400_000));
  return diffDays;
}

export function formatCompactTrafficBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'K', 'M', 'G', 'T'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, i);
  const decimals = i <= 1 ? 0 : val >= 100 ? 0 : val >= 10 ? 1 : 2;
  return `${Number(val.toFixed(decimals))}${units[i]}`;
}

export function formatUptimeDays(seconds: number | null): { value: string; unit: string } {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) {
    return { value: '—', unit: '' };
  }
  const days = Math.floor(seconds / 86400);
  if (days >= 1) return { value: String(days), unit: '天' };
  const hours = Math.floor(seconds / 3600);
  if (hours >= 1) return { value: String(hours), unit: '小时' };
  const mins = Math.max(1, Math.floor(seconds / 60));
  return { value: String(mins), unit: '分钟' };
}

export function formatExpiryShort(
  expiredAt?: string | number | null,
  nowMs = Date.now(),
): { value: string; unit: string; tone: 'normal' | 'warn' | 'danger' | 'success' | 'muted' } {
  if (!expiredAt) return { value: '—', unit: '', tone: 'muted' };
  const expMs = new Date(expiredAt).getTime();
  if (!Number.isFinite(expMs)) return { value: '—', unit: '', tone: 'muted' };
  const diffDays = Math.ceil((expMs - nowMs) / 86_400_000);
  if (diffDays <= 0) return { value: '已到期', unit: '', tone: 'danger' };
  if (diffDays > 36500) return { value: '长期', unit: '', tone: 'success' };
  if (diffDays <= 7) return { value: String(diffDays), unit: '天', tone: 'danger' };
  if (diffDays <= 30) return { value: String(diffDays), unit: '天', tone: 'warn' };
  return { value: String(diffDays), unit: '天', tone: 'normal' };
}

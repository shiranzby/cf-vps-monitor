import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPingTaskCardSummary,
  formatCompactTrafficBytes,
  formatExpiryShort,
  formatUptimeDays,
  getTrafficResetDays,
} from './pingCardSummary.ts';

const sampleTask = {
  id: 1,
  key: 'task_1',
  label: '广东电信',
  target: '1.1.1.1',
  type: 'ICMP',
  intervalSec: 60,
  color: '#00C853',
};

test('buildPingTaskCardSummary computes latest latency, loss rate, and 20 buckets', () => {
  const base = Date.parse('2026-12-01T10:00:00Z');
  const records = [
    { time: new Date(base).toISOString(), value: 42 },
    { time: new Date(base + 60_000).toISOString(), value: -1 },
    { time: new Date(base + 120_000).toISOString(), value: 84 },
    { time: new Date(base + 180_000).toISOString(), value: 86 },
  ];
  const summary = buildPingTaskCardSummary(sampleTask, records, 20);
  assert.equal(summary.latestMs, 86);
  assert.equal(summary.lossRate, 25);
  assert.equal(summary.buckets.length, 20);
  assert.equal(summary.buckets[0].sampleCount, 0);
  assert.equal(summary.buckets[17].lossPct, 100);
  assert.equal(summary.buckets[19].avgMs, 86);
});

test('formatCompactTrafficBytes formats G/T cleanly', () => {
  assert.equal(formatCompactTrafficBytes(915 * 1024 * 1024 * 1024), '915G');
  assert.equal(formatCompactTrafficBytes(1024 * 1024 * 1024 * 1024), '1T');
});

test('formatUptimeDays and formatExpiryShort format days cleanly', () => {
  assert.deepEqual(formatUptimeDays(43 * 86400 + 3600), { value: '43', unit: '天' });
  assert.deepEqual(formatUptimeDays(7200), { value: '2', unit: '小时' });
  const now = Date.parse('2026-12-01T00:00:00Z');
  const soon = formatExpiryShort('2026-12-05T00:00:00Z', now);
  assert.equal(soon.value, '4');
  assert.equal(soon.unit, '天');
  assert.equal(soon.tone, 'danger');
  assert.equal(getTrafficResetDays(6, null, now), 6);
});

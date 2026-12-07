import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerLoader } from '../test-support/worker-module.mjs';

function makeCtx() {
  const tasks = [];
  return {
    tasks,
    waitUntil(p) {
      tasks.push(p);
    },
    passThroughOnException() {},
  };
}

function loadWorker() {
  const { load } = createWorkerLoader();
  return load('worker/src/index.ts').default;
}

test('POST /internal/cron rejects unconfigured, missing/wrong token, and non-POST', async () => {
  const worker = loadWorker();
  const ctx = makeCtx();

  const r405 = await worker.fetch(new Request('https://example.com/internal/cron', { method: 'GET' }), {}, ctx);
  assert.equal(r405.status, 405);

  const r503 = await worker.fetch(new Request('https://example.com/internal/cron', { method: 'POST' }), {}, ctx);
  assert.equal(r503.status, 503);

  const env = { CRON_TOKEN: 'secret-token-123' };
  const r401Missing = await worker.fetch(new Request('https://example.com/internal/cron', { method: 'POST' }), env, ctx);
  assert.equal(r401Missing.status, 401);

  const r401Wrong = await worker.fetch(
    new Request('https://example.com/internal/cron', { method: 'POST', headers: { 'X-Cron-Token': 'wrong-token' } }),
    env,
    ctx,
  );
  assert.equal(r401Wrong.status, 401);
  assert.equal(ctx.tasks.length, 0);
});

test('POST /internal/cron accepts valid X-Cron-Token and Authorization Bearer with 202', async () => {
  const worker = loadWorker();
  const env = { CRON_TOKEN: 'secret-token-123' };

  const ctx1 = makeCtx();
  const r1 = await worker.fetch(
    new Request('https://example.com/internal/cron', { method: 'POST', headers: { 'X-Cron-Token': 'secret-token-123' } }),
    env,
    ctx1,
  );
  assert.equal(r1.status, 202);
  const body1 = await r1.json();
  assert.equal(body1.accepted, true);
  assert.equal(body1.task, 'cf-vps-monitor-maintenance');
  assert.equal(ctx1.tasks.length, 1);
  await Promise.allSettled(ctx1.tasks);

  const ctx2 = makeCtx();
  const r2 = await worker.fetch(
    new Request('https://example.com/internal/cron', { method: 'POST', headers: { Authorization: 'Bearer secret-token-123' } }),
    env,
    ctx2,
  );
  assert.equal(r2.status, 202);
  assert.equal(ctx2.tasks.length, 1);
  await Promise.allSettled(ctx2.tasks);
});

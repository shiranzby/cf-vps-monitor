import assert from 'node:assert/strict';
import test from 'node:test';
import { createDurableState, createSocket, createWorkerLoader } from '../../test-support/worker-module.mjs';

const stamp = '2026-12-01T00:00:00Z';
const nodeA = { uuid: 'node-a', name: 'Alpha', hidden: false, sort_order: 1, updated_at: stamp };
const nodeB = { uuid: 'node-b', name: 'Bravo', hidden: false, sort_order: 2, updated_at: stamp };

async function reorderFixture() {
  let rows = [nodeA, nodeB];
  const viewer = createSocket({ role: 'viewer', clientId: 'viewer', clientName: 'viewer', hidden: false,
    includeHidden: false, viewerExpiresAt: Date.now() + 120000 });
  const storage = createDurableState([], [viewer.ws]);
  const loader = createWorkerLoader({ db: {
    getClientsByIds: async (_db, uuids) => rows.filter(row => uuids.includes(row.uuid)),
    reorderClients: async (_db, uuids) => {
      rows = uuids.map((uuid, index) => ({ ...rows.find(row => row.uuid === uuid), sort_order: index + 1 }));
      return uuids.length;
    },
    listClients: async () => structuredClone(rows),
    listPublicClientRows: async () => structuredClone(rows),
    getSettingsByKeys: async () => ({ record_enabled: 'false' }),
    getSetting: async () => null, setSetting: async () => {}, insertAuditLog: async () => {},
    listPingTasks: async () => [], listAgentWebsiteProbeTasks: async () => [],
  } });
  const { LiveDataDO } = loader.load('worker/src/do/live-data.ts');
  const object = new LiveDataDO(storage.state, {});
  await object.fetch(new Request('https://do/admin-clients-snapshot', {
    method: 'PUT', body: JSON.stringify({ clients: [nodeA, nodeB] }),
  }));
  const env = { LIVE_DATA: { idFromName: value => value, get: () => ({ fetch: request => object.fetch(request) }) } };
  const context = { waitUntil: promise => storage.state.waitUntil(promise) };
  return { loader, object, storage, viewer, env, context };
}

test('a card reorder is broadcast as a reorder and stored in its new order', async () => {
  const { loader, object, storage, viewer, env, context } = await reorderFixture();
  const { adminRoutes } = loader.load('worker/src/routes/admin.ts');
  const response = await adminRoutes.fetch(new Request('https://panel.example.test/clients/reorder', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uuids: ['node-b', 'node-a'] }),
  }), env, context);
  assert.equal(response.status, 200);
  await storage.drain();

  const changed = viewer.messages.filter(message => message.type === 'metadata_changed');
  assert.ok(changed.length > 0, 'viewers are told about the new order');
  assert.ok(changed.every(message => message.reorder === true), 'the broadcast marks an explicit reorder');

  const snapshot = await (await object.fetch(new Request('https://do/admin-clients-snapshot'))).json();
  assert.deepEqual(snapshot.clients.map(client => `${client.sort_order}:${client.uuid}`), ['1:node-b', '2:node-a']);
  assert.deepEqual(snapshot.clients.map(client => client.name), ['Bravo', 'Alpha'], 'control fields survive the reorder');
});

test('public bootstrap is edge cacheable, always revalidated by browsers, and versioned by the live object', async () => {
  const { loader, object, storage, env, context } = await reorderFixture();
  await object.fetch(new Request('https://do/admin-clients-snapshot', {
    method: 'PUT', body: JSON.stringify({ clients: [nodeB, nodeA], mode: 'reorder' }),
  }));
  await storage.drain();
  const snapshot = await (await object.fetch(new Request('https://do/admin-clients-snapshot'))).json();

  const { publicRoutes } = loader.load('worker/src/routes/public.ts');
  const response = await publicRoutes.fetch(new Request('https://panel.example.test/public/bootstrap'), env, context);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'public, max-age=0, s-maxage=30, must-revalidate');
  const body = await response.json();
  assert.equal(body.metadata_version, String(snapshot.updatedAt));
});

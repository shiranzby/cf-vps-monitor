import assert from 'node:assert/strict';
import test from 'node:test';
import { productionModule } from '../../test/helpers/production-module.mjs';

const {
  shouldResetLocalCardOrder,
  buildFullCardOrder,
  applyClientSortOrder,
  clearStoredCardOrders,
  NODE_ORDER_STORAGE_KEY,
  NODE_GROUP_ORDER_STORAGE_KEY,
} = await import('./nodeCardOrder.ts');

test('only an explicit reorder event resets the local card order', () => {
  assert.equal(shouldResetLocalCardOrder(undefined), false);
  assert.equal(shouldResetLocalCardOrder({ force: true }), false);
  assert.equal(
    shouldResetLocalCardOrder({ clients: { upsert: [{ uuid: 'a', name: 'A', sort_order: 3 }] } }),
    false,
    'routine agent metadata syncs carry sort_order and must not wipe the saved order',
  );
  assert.equal(shouldResetLocalCardOrder({ reorder: 'true' }), false);
  assert.equal(shouldResetLocalCardOrder({ reorder: true, clients: { upsert: [{ uuid: 'a', sort_order: 1 }] } }), true);
});

test('a reorder of the visible cards keeps hidden or filtered cards in place', () => {
  const displayClients = [{ uuid: 'a' }, { uuid: 'h' }, { uuid: 'b' }, { uuid: 'c' }];
  assert.deepEqual(buildFullCardOrder(displayClients, ['c', 'a', 'b']), ['c', 'h', 'a', 'b']);
  assert.deepEqual(buildFullCardOrder(displayClients, ['b', 'a']), ['b', 'h', 'a', 'c']);
});

test('server order is applied to the client list without mutating it', () => {
  const clients = [
    { uuid: 'a', name: 'A', sort_order: 1 },
    { uuid: 'b', name: 'B', sort_order: 2 },
    { uuid: 'c', name: 'C', sort_order: 3 },
    { uuid: 'x', name: 'Unlisted', sort_order: 9 },
  ];
  const next = applyClientSortOrder(clients, ['c', 'a', 'b']);
  assert.deepEqual(next.map(client => `${client.sort_order}:${client.uuid}`), ['1:c', '2:a', '3:b', '9:x']);
  assert.equal(next.find(client => client.uuid === 'a').name, 'A');
  assert.deepEqual(clients.map(client => client.sort_order), [1, 2, 3, 9], 'input stays untouched');
});

function loadPublicDataEvents() {
  const storage = new Map();
  const sent = [];
  let deliver;
  const module = productionModule('src/utils/publicDataEvents.ts', {
    './crossTabEvents': {
      broadcastCrossTab: (event, detail) => sent.push(detail),
      subscribeCrossTab: (event, callback) => { deliver = callback; return () => {}; },
    },
  }, {
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: key => storage.delete(key),
    },
  });
  return { module, sent, deliver: raw => deliver(raw) };
}

test('public data events keep the reorder marker across tabs', () => {
  const { module, sent, deliver } = loadPublicDataEvents();
  module.notifyPublicDataUpdated({ reorder: true, clients: { upsert: [{ uuid: 'a', sort_order: 1 }] } });
  assert.equal(sent.at(-1).reorder, true);
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1).clients.upsert)), [{ uuid: 'a', sort_order: 1 }]);

  module.notifyPublicDataUpdated({ clients: { upsert: [{ uuid: 'a', sort_order: 1 }] } });
  assert.equal(sent.at(-1).reorder, undefined, 'routine syncs stay unmarked');

  const received = [];
  module.subscribePublicDataUpdated(detail => received.push(detail));
  deliver({ reorder: true, clients: { upsert: [{ uuid: 'b', sort_order: 2 }] } });
  assert.equal(received.at(-1).reorder, true);
});

test('clearStoredCardOrders resets both node order and per-group order storage', () => {
  const storage = new Map([
    [NODE_ORDER_STORAGE_KEY, '["b","a"]'],
    [NODE_GROUP_ORDER_STORAGE_KEY, '{"hk":["b","a"]}'],
  ]);
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
  };
  clearStoredCardOrders();
  assert.equal(storage.get(NODE_ORDER_STORAGE_KEY), '[]');
  assert.equal(storage.get(NODE_GROUP_ORDER_STORAGE_KEY), '{}');
});

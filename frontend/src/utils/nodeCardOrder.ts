import { setLocalStorageItem } from './browserStorage.ts';

export const NODE_ORDER_STORAGE_KEY = 'cf-monitor-node-order-v1';
export const NODE_GROUP_ORDER_STORAGE_KEY = 'cf-monitor-node-group-orders-v1';

type OrderedClient = { uuid: string; sort_order?: number };

/** Only an administrator's explicit reorder replaces the locally saved card order. */
export function shouldResetLocalCardOrder(detail?: { reorder?: unknown } | null): boolean {
  return detail?.reorder === true;
}

export function clearStoredCardOrders(): void {
  setLocalStorageItem(NODE_ORDER_STORAGE_KEY, '[]');
  setLocalStorageItem(NODE_GROUP_ORDER_STORAGE_KEY, '{}');
}

/** Applies a reorder of the visible cards while hidden or filtered cards keep their slots. */
export function buildFullCardOrder(displayClients: ReadonlyArray<{ uuid: string }>, orderedVisibleUuids: readonly string[]): string[] {
  const visible = new Set(orderedVisibleUuids);
  let cursor = 0;
  return displayClients.map(client => visible.has(client.uuid) ? orderedVisibleUuids[cursor++] : client.uuid);
}

export function applyClientSortOrder<T extends OrderedClient>(clients: readonly T[], orderedUuids: readonly string[]): T[] {
  const positions = new Map(orderedUuids.map((uuid, index) => [uuid, index + 1]));
  return clients
    .map(client => positions.has(client.uuid) ? { ...client, sort_order: positions.get(client.uuid) } : client)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
}

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ClientInfo } from '../types';
import { fetchWithBootstrapRetry } from '../utils/api';
import {
  normalizePingRecords,
  normalizePingTask,
  pingTaskAppliesToClient,
  type NormalizedPingTask,
} from '../utils/pingChart';
import {
  buildPingTaskCardSummary,
  type PingTaskCardSummary,
} from '../utils/pingCardSummary';

const PING_SUMMARY_REFRESH_MS = 120_000;
const MAX_CARD_PING_TASKS = 4;
const CARD_PING_BUCKET_COUNT = 20;
const CARD_PING_LIMIT = 40;
const BATCH_CONCURRENCY = 3;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function useNodePingSummaries(
  clients: ClientInfo[] | undefined,
  includeHidden: boolean,
): Record<string, PingTaskCardSummary[]> {
  const [byClient, setByClient] = useState<Record<string, PingTaskCardSummary[]>>({});
  const clientUuidsKey = useMemo(
    () => (clients || []).map((c) => c.uuid).sort().join(','),
    [clients],
  );
  const clientsRef = useRef<ClientInfo[]>(clients || []);
  clientsRef.current = clients || [];

  useEffect(() => {
    const activeClients = clientsRef.current;
    if (activeClients.length === 0) {
      setByClient({});
      return;
    }

    let cancelled = false;
    let activeController: AbortController | null = null;

    const loadSummaries = async () => {
      if (cancelled || document.hidden) return;
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;

      try {
        const hiddenQuery = includeHidden ? '&include_hidden=1' : '';
        const taskRes = await fetchWithBootstrapRetry(
          `/api/task/ping${includeHidden ? '?include_hidden=1' : ''}`,
          { signal: controller.signal },
        );
        if (!taskRes.ok || cancelled) return;
        const rawTasks = await taskRes.json();
        const taskList = Array.isArray(rawTasks) ? rawTasks : [];
        if (taskList.length === 0) {
          if (!cancelled) setByClient({});
          return;
        }

        const workItems: Array<{ uuid: string; tasks: NormalizedPingTask[] }> = [];
        for (const client of activeClients) {
          const applicable = taskList
            .filter((t) => pingTaskAppliesToClient(t, client.uuid))
            .map((t, idx) => normalizePingTask(t, idx))
            .filter((t): t is NormalizedPingTask => Boolean(t))
            .slice(0, MAX_CARD_PING_TASKS);
          if (applicable.length > 0) {
            workItems.push({ uuid: client.uuid, tasks: applicable });
          }
        }

        if (workItems.length === 0) {
          if (!cancelled) setByClient({});
          return;
        }

        const cursor = new Date().toISOString();
        const nextMap: Record<string, PingTaskCardSummary[]> = {};

        for (let i = 0; i < workItems.length; i += BATCH_CONCURRENCY) {
          if (cancelled || controller.signal.aborted) return;
          const chunk = workItems.slice(i, i + BATCH_CONCURRENCY);
          await Promise.all(
            chunk.map(async ({ uuid, tasks }) => {
              const baseIntervalSec = Math.min(...tasks.map((t) => t.intervalSec));
              const taskSpecs = tasks
                .map((t) => `${t.id}:${CARD_PING_LIMIT}:${t.intervalSec}`)
                .join(',');
              try {
                const res = await fetch(
                  `/api/records/ping/batch?uuid=${encodeURIComponent(uuid)}&task_specs=${encodeURIComponent(taskSpecs)}&base_interval=${baseIntervalSec}&limit=${CARD_PING_LIMIT}&cursor=${encodeURIComponent(cursor)}${hiddenQuery}`,
                  { signal: controller.signal },
                );
                if (!res.ok) {
                  nextMap[uuid] = tasks.map((task) =>
                    buildPingTaskCardSummary(task, [], CARD_PING_BUCKET_COUNT),
                  );
                  return;
                }
                const payload = asRecord(await res.json());
                nextMap[uuid] = tasks.map((task) => {
                  const records = normalizePingRecords(payload?.[String(task.id)]);
                  return buildPingTaskCardSummary(task, records, CARD_PING_BUCKET_COUNT);
                });
              } catch (err) {
                if (controller.signal.aborted) return;
                nextMap[uuid] = tasks.map((task) =>
                  buildPingTaskCardSummary(task, [], CARD_PING_BUCKET_COUNT),
                );
              }
            }),
          );
        }

        if (!cancelled && !controller.signal.aborted) {
          setByClient(nextMap);
        }
      } catch {
        // Silently ignore transient network aborts; cards remain fully functional.
      }
    };

    loadSummaries();
    const onVisibility = () => {
      if (!document.hidden) loadSummaries();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const timer = window.setInterval(loadSummaries, PING_SUMMARY_REFRESH_MS);

    return () => {
      cancelled = true;
      activeController?.abort();
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(timer);
    };
  }, [clientUuidsKey, includeHidden]);

  return byClient;
}

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box } from '@radix-ui/themes';
import { ClientInfo } from '../types';

interface SortableNodeGridProps {
  nodes: ClientInfo[];
  className?: string;
  style?: React.CSSProperties;
  renderCard: (client: ClientInfo) => React.ReactNode;
  onReorder: (orderedUuids: string[]) => void;
}

const LONG_PRESS_MS = 220;
const MOVE_CANCEL_PX = 8;
const SWAP_COOLDOWN_MS = 110;
const CORE_INSET_RATIO = 0.14; // 14% inset per side -> 72% core hit zone, 28% deadzone across gap

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest('button, input, textarea, select, [role="button"], .nc-console-btn, a:not(.node-card-link)'),
  );
}

function reorderArray(list: string[], fromIndex: number, toIndex: number): string[] {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return list;
  const next = list.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export default function SortableNodeGrid({
  nodes,
  className,
  style,
  renderCard,
  onReorder,
}: SortableNodeGridProps) {
  const [dragUuid, setDragUuid] = useState<string | null>(null);
  const [previewOrder, setPreviewOrder] = useState<string[] | null>(null);
  const [dragBoxSize, setDragBoxSize] = useState<{ width: number; height: number } | null>(null);

  const slotElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const flipPrevRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const suppressClickUntilRef = useRef<number>(0);

  // Mutable drag session state (avoid stale closures in window pointer listeners)
  const sessionRef = useRef<{
    pendingTimer: number | null;
    pendingUuid: string | null;
    pointerId: number | null;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    activeUuid: string | null;
    offsetX: number;
    offsetY: number;
    slotRects: DOMRect[];
    currentOrder: string[];
    initialOrder: string[];
    lastSwapAt: number;
  }>({
    pendingTimer: null,
    pendingUuid: null,
    pointerId: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    activeUuid: null,
    offsetX: 0,
    offsetY: 0,
    slotRects: [],
    currentOrder: [],
    initialOrder: [],
    lastSwapAt: 0,
  });

  const nodesByUuid = useMemo(() => {
    const map = new Map<string, ClientInfo>();
    for (const node of nodes) map.set(node.uuid, node);
    return map;
  }, [nodes]);

  const displayedNodes = useMemo(() => {
    if (!previewOrder) return nodes;
    const result: ClientInfo[] = [];
    for (const uuid of previewOrder) {
      const item = nodesByUuid.get(uuid);
      if (item) result.push(item);
    }
    // Append any newly arrived nodes not in previewOrder
    for (const node of nodes) {
      if (!previewOrder.includes(node.uuid)) result.push(node);
    }
    return result;
  }, [nodes, nodesByUuid, previewOrder]);

  // FLIP animation whenever previewOrder changes during drag
  useLayoutEffect(() => {
    const prevRects = flipPrevRectsRef.current;
    if (prevRects.size === 0) return;
    flipPrevRectsRef.current = new Map();

    const activeUuid = sessionRef.current.activeUuid;
    for (const [uuid, prev] of prevRects.entries()) {
      if (uuid === activeUuid) continue;
      const el = slotElsRef.current.get(uuid);
      if (!el) continue;
      const next = el.getBoundingClientRect();
      const dx = prev.left - next.left;
      const dy = prev.top - next.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;

      el.style.transition = 'none';
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      // Force reflow so the inverse transform commits before animating back to 0
      void el.offsetWidth;
      el.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'translate3d(0, 0, 0)';
    }
  }, [previewOrder]);

  const clearPendingTimer = useCallback(() => {
    const s = sessionRef.current;
    if (s.pendingTimer !== null) {
      window.clearTimeout(s.pendingTimer);
      s.pendingTimer = null;
    }
    s.pendingUuid = null;
  }, []);

  const updateOverlayPosition = useCallback((clientX: number, clientY: number) => {
    const el = overlayRef.current;
    if (!el) return;
    const s = sessionRef.current;
    const x = clientX - s.offsetX;
    const y = clientY - s.offsetY;
    el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1.025)`;
  }, []);

  const finishDrag = useCallback((commit: boolean) => {
    const s = sessionRef.current;
    clearPendingTimer();
    const wasActive = s.activeUuid !== null;
    const finalOrder = s.currentOrder.slice();
    const initialOrder = s.initialOrder.slice();

    s.activeUuid = null;
    s.pointerId = null;
    s.slotRects = [];
    s.currentOrder = [];
    s.initialOrder = [];

    document.body.classList.remove('is-node-dragging');
    setDragUuid(null);
    setDragBoxSize(null);
    setPreviewOrder(null);

    if (wasActive) {
      suppressClickUntilRef.current = Date.now() + 400;
      const changed =
        commit &&
        finalOrder.length === initialOrder.length &&
        finalOrder.some((uuid, idx) => uuid !== initialOrder[idx]);
      if (changed) {
        onReorder(finalOrder);
      }
    }
  }, [clearPendingTimer, onReorder]);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const s = sessionRef.current;
      if (s.pointerId !== null && e.pointerId !== s.pointerId) return;

      s.lastX = e.clientX;
      s.lastY = e.clientY;

      // Cancel long-press if user starts scrolling/dragging before threshold
      if (s.pendingTimer !== null && s.activeUuid === null) {
        const dist = Math.hypot(e.clientX - s.startX, e.clientY - s.startY);
        if (dist > MOVE_CANCEL_PX) {
          clearPendingTimer();
          s.pointerId = null;
        }
        return;
      }

      if (s.activeUuid === null) return;

      e.preventDefault();
      updateOverlayPosition(e.clientX, e.clientY);

      const curIdx = s.currentOrder.indexOf(s.activeUuid);
      if (curIdx < 0 || curIdx >= s.slotRects.length) return;

      const px = e.clientX;
      const py = e.clientY;

      // 1. If pointer is still inside current static slot, never oscillate
      const curRect = s.slotRects[curIdx];
      if (
        px >= curRect.left &&
        px <= curRect.right &&
        py >= curRect.top &&
        py <= curRect.bottom
      ) {
        return;
      }

      // 2. Respect short swap cooldown to avoid rapid boundary oscillation
      const now = Date.now();
      if (now - s.lastSwapAt < SWAP_COOLDOWN_MS) return;

      // 3. Hit-test against STATIC slot core zones (inner 72% box -> 28% deadzone across gap)
      let targetIdx = -1;
      for (let i = 0; i < s.slotRects.length; i++) {
        if (i === curIdx) continue;
        const rect = s.slotRects[i];
        const padX = rect.width * CORE_INSET_RATIO;
        const padY = rect.height * CORE_INSET_RATIO;
        if (
          px >= rect.left + padX &&
          px <= rect.right - padX &&
          py >= rect.top + padY &&
          py <= rect.bottom - padY
        ) {
          targetIdx = i;
          break;
        }
      }

      if (targetIdx < 0 || targetIdx === curIdx) return;

      // Snapshot sibling rects before updating preview order for FLIP animation
      const prevRects = new Map<string, DOMRect>();
      for (const uuid of s.currentOrder) {
        if (uuid === s.activeUuid) continue;
        const el = slotElsRef.current.get(uuid);
        if (el) prevRects.set(uuid, el.getBoundingClientRect());
      }
      flipPrevRectsRef.current = prevRects;

      const nextOrder = reorderArray(s.currentOrder, curIdx, targetIdx);
      s.currentOrder = nextOrder;
      s.lastSwapAt = now;
      setPreviewOrder(nextOrder);
    };

    const handlePointerUp = (e: PointerEvent) => {
      const s = sessionRef.current;
      if (s.pointerId !== null && e.pointerId !== s.pointerId) return;
      if (s.activeUuid !== null || s.pendingTimer !== null) {
        finishDrag(true);
      }
    };

    const handlePointerCancel = () => {
      const s = sessionRef.current;
      if (s.activeUuid !== null || s.pendingTimer !== null) {
        finishDrag(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && sessionRef.current.activeUuid !== null) {
        finishDrag(false);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('keydown', handleKeyDown);
      clearPendingTimer();
      document.body.classList.remove('is-node-dragging');
    };
  }, [clearPendingTimer, finishDrag, updateOverlayPosition]);

  // Position floating overlay on first frame after activation
  useLayoutEffect(() => {
    if (!dragUuid) return;
    const s = sessionRef.current;
    updateOverlayPosition(s.lastX, s.lastY);
  }, [dragUuid, updateOverlayPosition]);

  const handleSlotPointerDown = (uuid: string, e: React.PointerEvent<HTMLDivElement>) => {
    if (nodes.length <= 1) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (isInteractiveTarget(e.target)) return;

    clearPendingTimer();
    const s = sessionRef.current;
    s.pointerId = e.pointerId;
    s.pendingUuid = uuid;
    s.startX = e.clientX;
    s.startY = e.clientY;
    s.lastX = e.clientX;
    s.lastY = e.clientY;

    const initialUuids = nodes.map((n) => n.uuid);

    s.pendingTimer = window.setTimeout(() => {
      s.pendingTimer = null;
      const cardEl = slotElsRef.current.get(uuid);
      if (!cardEl) return;

      // Capture STATIC slot rects in current grid order before any card moves
      const slotRects: DOMRect[] = [];
      for (const id of initialUuids) {
        const el = slotElsRef.current.get(id);
        if (el) slotRects.push(el.getBoundingClientRect());
      }
      if (slotRects.length !== initialUuids.length) return;

      const cardRect = cardEl.getBoundingClientRect();
      s.activeUuid = uuid;
      s.offsetX = s.lastX - cardRect.left;
      s.offsetY = s.lastY - cardRect.top;
      s.slotRects = slotRects;
      s.initialOrder = initialUuids;
      s.currentOrder = initialUuids.slice();
      s.lastSwapAt = 0;

      document.body.classList.add('is-node-dragging');
      setDragBoxSize({ width: cardRect.width, height: cardRect.height });
      setPreviewOrder(initialUuids.slice());
      setDragUuid(uuid);
    }, LONG_PRESS_MS);
  };

  const handleClickCapture = (e: React.MouseEvent) => {
    if (Date.now() < suppressClickUntilRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const draggedClient = dragUuid ? nodesByUuid.get(dragUuid) || null : null;

  return (
    <>
      <Box
        className={className}
        style={style}
        onClickCapture={handleClickCapture}
      >
        {displayedNodes.map((client) => {
          const isPlaceholder = dragUuid === client.uuid;
          return (
            <div
              key={client.uuid}
              ref={(el) => {
                if (el) slotElsRef.current.set(client.uuid, el);
                else slotElsRef.current.delete(client.uuid);
              }}
              className={`sortable-node-slot${isPlaceholder ? ' is-placeholder' : ''}`}
              draggable={false}
              onDragStart={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onMouseDown={(e) => {
                if (e.button === 0 && !isInteractiveTarget(e.target)) {
                  e.preventDefault();
                }
              }}
              onPointerDown={(e) => handleSlotPointerDown(client.uuid, e)}
              onContextMenu={(e) => {
                if (sessionRef.current.activeUuid !== null) e.preventDefault();
              }}
            >
              {renderCard(client)}
            </div>
          );
        })}
      </Box>

      {draggedClient && dragBoxSize && (
        <div
          ref={overlayRef}
          className="sortable-node-overlay"
          style={{
            width: `${dragBoxSize.width}px`,
            height: `${dragBoxSize.height}px`,
          }}
        >
          {renderCard(draggedClient)}
        </div>
      )}
    </>
  );
}

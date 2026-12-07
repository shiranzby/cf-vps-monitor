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

const TOUCH_LONG_PRESS_MS = 180;
const MOUSE_DRAG_START_PX = 6;
const TOUCH_MOVE_CANCEL_PX = 8;
const SWAP_COOLDOWN_MS = 90;
// Hysteresis margin (px): target slot center must be at least 28px closer than current slot center.
// Prevents oscillation right on the boundary between two adjacent cards, while NEVER getting stuck
// in a deadzone when dragging fast across multiple cards.
const HYSTERESIS_PX = 28;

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
  // Live data re-renders the parent mid-drag; reading the latest callback from a ref
  // keeps finishDrag stable so the window pointer listeners stay bound.
  const onReorderRef = useRef(onReorder);
  useLayoutEffect(() => {
    onReorderRef.current = onReorder;
  }, [onReorder]);

  // Mutable drag session state (avoid stale closures in window pointer listeners)
  const sessionRef = useRef<{
    pendingTimer: number | null;
    pendingUuid: string | null;
    pendingPointerType: string;
    pendingInitialUuids: string[];
    pointerId: number | null;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    activeUuid: string | null;
    offsetX: number;
    offsetY: number;
    cardWidth: number;
    cardHeight: number;
    scrollX: number;
    scrollY: number;
    slotRects: DOMRect[];
    currentOrder: string[];
    initialOrder: string[];
    lastSwapAt: number;
  }>({
    pendingTimer: null,
    pendingUuid: null,
    pendingPointerType: 'mouse',
    pendingInitialUuids: [],
    pointerId: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    activeUuid: null,
    offsetX: 0,
    offsetY: 0,
    cardWidth: 0,
    cardHeight: 0,
    scrollX: 0,
    scrollY: 0,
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
    s.pendingInitialUuids = [];
  }, []);

  const activateDrag = useCallback((uuid: string, initialUuids: string[]) => {
    const s = sessionRef.current;
    const cardEl = slotElsRef.current.get(uuid);
    if (!cardEl) return false;

    const slotRects: DOMRect[] = [];
    for (const id of initialUuids) {
      const el = slotElsRef.current.get(id);
      if (el) slotRects.push(el.getBoundingClientRect());
    }
    if (slotRects.length !== initialUuids.length) return false;

    const cardRect = cardEl.getBoundingClientRect();
    s.activeUuid = uuid;
    s.pendingUuid = null;
    s.pendingInitialUuids = [];
    s.offsetX = s.startX - cardRect.left;
    s.offsetY = s.startY - cardRect.top;
    s.cardWidth = cardRect.width;
    s.cardHeight = cardRect.height;
    s.scrollX = window.scrollX;
    s.scrollY = window.scrollY;
    s.slotRects = slotRects;
    s.initialOrder = initialUuids;
    s.currentOrder = initialUuids.slice();
    s.lastSwapAt = 0;

    document.body.classList.add('is-node-dragging');
    setDragBoxSize({ width: cardRect.width, height: cardRect.height });
    setPreviewOrder(initialUuids.slice());
    setDragUuid(uuid);
    return true;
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
        onReorderRef.current(finalOrder);
      }
    }
  }, [clearPendingTimer]);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const s = sessionRef.current;
      if (s.pointerId !== null && e.pointerId !== s.pointerId) return;

      s.lastX = e.clientX;
      s.lastY = e.clientY;

      // Before drag activates:
      // - Mouse: start dragging immediately once moved >= 6px (no delay!)
      // - Touch: cancel long-press if user starts scrolling (>8px before 180ms)
      if (s.pendingUuid !== null && s.activeUuid === null) {
        const dist = Math.hypot(e.clientX - s.startX, e.clientY - s.startY);
        if (s.pendingPointerType === 'touch') {
          if (dist > TOUCH_MOVE_CANCEL_PX) {
            clearPendingTimer();
            s.pointerId = null;
          }
          return;
        }
        if (dist >= MOUSE_DRAG_START_PX) {
          const uuid = s.pendingUuid;
          const initialUuids = s.pendingInitialUuids.slice();
          if (!activateDrag(uuid, initialUuids)) return;
        } else {
          return;
        }
      }

      if (s.activeUuid === null) return;

      e.preventDefault();
      updateOverlayPosition(e.clientX, e.clientY);

      const curIdx = s.currentOrder.indexOf(s.activeUuid);
      if (curIdx < 0 || curIdx >= s.slotRects.length) return;

      // Use the floating card's center against STATIC slot centers with nearest-slot + hysteresis.
      // This never gets stuck in inter-card gaps AND never oscillates on boundaries.
      const cx = e.clientX - s.offsetX + s.cardWidth / 2;
      const cy = e.clientY - s.offsetY + s.cardHeight / 2;

      const curRect = s.slotRects[curIdx];
      const curCenterX = curRect.left + curRect.width / 2;
      const curCenterY = curRect.top + curRect.height / 2;
      const distToCur = Math.hypot(cx - curCenterX, cy - curCenterY);

      let nearestIdx = curIdx;
      let nearestDist = distToCur;
      for (let i = 0; i < s.slotRects.length; i++) {
        if (i === curIdx) continue;
        const rect = s.slotRects[i];
        const dist = Math.hypot(
          cx - (rect.left + rect.width / 2),
          cy - (rect.top + rect.height / 2),
        );
        if (dist < nearestDist) {
          nearestDist = dist;
          nearestIdx = i;
        }
      }

      if (nearestIdx === curIdx) return;
      // Require target slot center to be meaningfully closer than current slot center (hysteresis)
      if (nearestDist + HYSTERESIS_PX >= distToCur) return;

      const now = Date.now();
      if (now - s.lastSwapAt < SWAP_COOLDOWN_MS) return;

      const targetIdx = nearestIdx;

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
      if (s.activeUuid !== null || s.pendingUuid !== null || s.pendingTimer !== null) {
        finishDrag(true);
      }
    };

    const handlePointerCancel = () => {
      const s = sessionRef.current;
      if (s.activeUuid !== null || s.pendingUuid !== null || s.pendingTimer !== null) {
        finishDrag(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && sessionRef.current.activeUuid !== null) {
        finishDrag(false);
      }
    };

    const handleScroll = () => {
      const s = sessionRef.current;
      if (s.activeUuid === null || s.slotRects.length === 0) return;
      const dx = s.scrollX - window.scrollX;
      const dy = s.scrollY - window.scrollY;
      if (dx === 0 && dy === 0) return;
      s.scrollX = window.scrollX;
      s.scrollY = window.scrollY;
      s.slotRects = s.slotRects.map(
        (r) => new DOMRect(r.left + dx, r.top + dy, r.width, r.height),
      );
    };

    const handleResize = () => {
      if (sessionRef.current.activeUuid !== null) {
        finishDrag(false);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
      clearPendingTimer();
      document.body.classList.remove('is-node-dragging');
    };
  }, [activateDrag, clearPendingTimer, finishDrag, updateOverlayPosition]);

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
    const initialUuids = nodes.map((n) => n.uuid);
    s.pointerId = e.pointerId;
    s.pendingUuid = uuid;
    s.pendingPointerType = e.pointerType || 'mouse';
    s.pendingInitialUuids = initialUuids;
    s.startX = e.clientX;
    s.startY = e.clientY;
    s.lastX = e.clientX;
    s.lastY = e.clientY;

    // Touch keeps a brief 180ms hold so vertical page scrolling isn't hijacked;
    // Mouse activates immediately on >=6px drag with zero delay.
    if (e.pointerType === 'touch') {
      s.pendingTimer = window.setTimeout(() => {
        s.pendingTimer = null;
        activateDrag(uuid, initialUuids);
      }, TOUCH_LONG_PRESS_MS);
    }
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
              style={isPlaceholder ? { opacity: 0.22 } : undefined}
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

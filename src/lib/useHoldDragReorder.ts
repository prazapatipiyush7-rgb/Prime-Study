import React, { useCallback, useEffect, useRef, useState } from 'react';

export function arrayMove<T>(arr: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= arr.length ||
    toIndex >= arr.length ||
    fromIndex === toIndex
  ) {
    return arr;
  }
  const next = arr.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export interface UseHoldDragReorderOptions<T> {
  items: T[];
  getId: (item: T) => string;
  enabled: boolean;
  holdDelayMs?: number;
  canSwap?: (draggedItem: T, targetItem: T) => boolean;
  onCommit: (nextItems: T[]) => void | Promise<void>;
}

export interface HoldDragItemProps {
  'data-drag-item-id': string;
  onPointerDown: (e: React.PointerEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  style?: React.CSSProperties;
}

export function useHoldDragReorder<T>({
  items,
  getId,
  enabled,
  holdDelayMs = 220,
  canSwap,
  onCommit,
}: UseHoldDragReorderOptions<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [draftItems, setDraftItems] = useState<T[] | null>(null);

  const itemsRef = useRef(items);
  itemsRef.current = items;

  const getIdRef = useRef(getId);
  getIdRef.current = getId;

  const canSwapRef = useRef(canSwap);
  canSwapRef.current = canSwap;

  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  const draftRef = useRef<T[] | null>(null);
  const lastDragEndedAtRef = useRef(0);

  const pendingRef = useRef<{
    id: string;
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  const activeRef = useRef<{
    id: string;
    pointerId: number;
    pointerX: number;
    pointerY: number;
    initialIds: string[];
    lastSwapAt: number;
    lastSwappedTargetId: string;
    lastSwapX: number;
    lastSwapY: number;
    rafId: number | null;
  } | null>(null);

  const clearPending = useCallback(() => {
    if (pendingRef.current) {
      clearTimeout(pendingRef.current.timer);
      pendingRef.current = null;
    }
  }, []);

  const restoreDocumentScrollStyles = useCallback(() => {
    document.body.style.userSelect = '';
    document.body.style.touchAction = '';
  }, []);

  const updateDraftOrderAtPoint = useCallback((clientX: number, clientY: number) => {
    const active = activeRef.current;
    const container = containerRef.current;
    const currentList = draftRef.current;
    if (!active || !container || !currentList) return;

    const now = Date.now();
    if (now - active.lastSwapAt < 85) return;

    const els = container.querySelectorAll<HTMLElement>('[data-drag-item-id]');
    let hoveredId: string | null = null;

    for (const el of els) {
      const candidateId = el.getAttribute('data-drag-item-id');
      if (!candidateId) continue;
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        hoveredId = candidateId;
        break;
      }
    }

    if (!hoveredId || hoveredId === active.id) return;

    if (
      hoveredId === active.lastSwappedTargetId &&
      Math.hypot(clientX - active.lastSwapX, clientY - active.lastSwapY) < 14
    ) {
      return;
    }

    const fromIndex = currentList.findIndex((item) => getIdRef.current(item) === active.id);
    const toIndex = currentList.findIndex((item) => getIdRef.current(item) === hoveredId);
    if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) return;

    if (canSwapRef.current && !canSwapRef.current(currentList[fromIndex], currentList[toIndex])) {
      return;
    }

    const nextList = arrayMove(currentList, fromIndex, toIndex);
    draftRef.current = nextList;
    setDraftItems(nextList);

    active.lastSwapAt = now;
    active.lastSwappedTargetId = hoveredId;
    active.lastSwapX = clientX;
    active.lastSwapY = clientY;
  }, []);

  const startActiveDrag = useCallback(
    (id: string, pointerId: number, clientX: number, clientY: number) => {
      clearPending();
      const snapshot = itemsRef.current.slice();
      if (!snapshot.some((item) => getIdRef.current(item) === id)) return;

      draftRef.current = snapshot;
      setDraftItems(snapshot);
      setDraggingId(id);

      document.body.style.userSelect = 'none';
      document.body.style.touchAction = 'none';

      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(14);
        } catch {
          // ignore vibration permission errors
        }
      }

      const tickAutoScroll = () => {
        const cur = activeRef.current;
        if (!cur) return;

        const edgeThreshold = 74;
        let windowDelta = 0;
        if (cur.pointerY < edgeThreshold) {
          windowDelta = -7;
        } else if (cur.pointerY > window.innerHeight - edgeThreshold) {
          windowDelta = 7;
        }
        if (windowDelta !== 0) {
          window.scrollBy(0, windowDelta);
        }

        const container = containerRef.current;
        if (container && container.scrollHeight > container.clientHeight + 4) {
          const rect = container.getBoundingClientRect();
          if (cur.pointerY < rect.top + 44) {
            container.scrollTop -= 6;
          } else if (cur.pointerY > rect.bottom - 44) {
            container.scrollTop += 6;
          }
        }

        if (windowDelta !== 0) {
          updateDraftOrderAtPoint(cur.pointerX, cur.pointerY);
        }

        cur.rafId = requestAnimationFrame(tickAutoScroll);
      };

      activeRef.current = {
        id,
        pointerId,
        pointerX: clientX,
        pointerY: clientY,
        initialIds: snapshot.map((item) => getIdRef.current(item)),
        lastSwapAt: 0,
        lastSwappedTargetId: '',
        lastSwapX: clientX,
        lastSwapY: clientY,
        rafId: requestAnimationFrame(tickAutoScroll),
      };
    },
    [clearPending, updateDraftOrderAtPoint]
  );

  const finishDrag = useCallback(
    (commit: boolean) => {
      clearPending();
      const active = activeRef.current;
      if (!active) return;

      if (active.rafId !== null) {
        cancelAnimationFrame(active.rafId);
      }
      activeRef.current = null;

      const finalItems = draftRef.current;
      draftRef.current = null;
      setDraggingId(null);
      setDraftItems(null);
      restoreDocumentScrollStyles();
      lastDragEndedAtRef.current = Date.now();

      if (commit && finalItems) {
        const finalIds = finalItems.map((item) => getIdRef.current(item));
        const changed =
          finalIds.length === active.initialIds.length &&
          finalIds.some((id, idx) => id !== active.initialIds[idx]);
        if (changed) {
          void onCommitRef.current(finalItems);
        }
      }
    },
    [clearPending, restoreDocumentScrollStyles]
  );

  useEffect(() => {
    if (!enabled) {
      finishDrag(false);
    }
  }, [enabled, finishDrag]);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const active = activeRef.current;
      if (active && e.pointerId === active.pointerId) {
        active.pointerX = e.clientX;
        active.pointerY = e.clientY;
        updateDraftOrderAtPoint(e.clientX, e.clientY);
        return;
      }

      const pending = pendingRef.current;
      if (pending && e.pointerId === pending.pointerId) {
        const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
        if (pending.pointerType === 'mouse') {
          if (dist > 8) {
            startActiveDrag(pending.id, pending.pointerId, e.clientX, e.clientY);
          }
        } else if (dist > 10) {
          // Finger moved before hold timer elapsed: cancel drag so normal scrolling stays smooth
          clearPending();
        }
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (pendingRef.current && e.pointerId === pendingRef.current.pointerId) {
        clearPending();
      }
      if (activeRef.current && e.pointerId === activeRef.current.pointerId) {
        finishDrag(true);
      }
    };

    const handlePointerCancel = (e: PointerEvent) => {
      if (pendingRef.current && e.pointerId === pendingRef.current.pointerId) {
        clearPending();
      }
      if (activeRef.current && e.pointerId === activeRef.current.pointerId) {
        finishDrag(true);
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (activeRef.current) {
        // Lock mobile browser/WebView scrolling while actively dragging
        if (e.cancelable) {
          e.preventDefault();
        }
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('touchmove', handleTouchMove);
      clearPending();
      if (activeRef.current?.rafId != null) {
        cancelAnimationFrame(activeRef.current.rafId);
      }
      restoreDocumentScrollStyles();
    };
  }, [clearPending, finishDrag, restoreDocumentScrollStyles, startActiveDrag, updateDraftOrderAtPoint]);

  const handleItemPointerDown = useCallback(
    (id: string, e: React.PointerEvent) => {
      if (!enabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const target = e.target as HTMLElement | null;
      if (target && target.closest('[data-no-drag="true"], input, textarea, select')) {
        return;
      }

      clearPending();
      const pointerId = e.pointerId;
      const pointerType = e.pointerType || 'touch';
      const startX = e.clientX;
      const startY = e.clientY;
      const delay = pointerType === 'mouse' ? Math.min(holdDelayMs, 170) : holdDelayMs;

      const timer = setTimeout(() => {
        startActiveDrag(id, pointerId, startX, startY);
      }, delay);

      pendingRef.current = {
        id,
        pointerId,
        pointerType,
        startX,
        startY,
        timer,
      };
    },
    [clearPending, enabled, holdDelayMs, startActiveDrag]
  );

  const wasRecentlyDragged = useCallback(() => {
    return activeRef.current !== null || Date.now() - lastDragEndedAtRef.current < 240;
  }, []);

  const getItemProps = useCallback(
    (id: string): HoldDragItemProps => ({
      'data-drag-item-id': id,
      onPointerDown: (e: React.PointerEvent) => handleItemPointerDown(id, e),
      onContextMenu: (e: React.MouseEvent) => {
        if (enabled) {
          e.preventDefault();
        }
      },
      style: enabled
        ? {
            WebkitUserSelect: 'none',
            userSelect: 'none',
            WebkitTouchCallout: 'none',
          }
        : undefined,
    }),
    [enabled, handleItemPointerDown]
  );

  return {
    containerRef,
    displayItems: draftItems ?? items,
    draggingId,
    isDragging: draggingId !== null,
    getItemProps,
    wasRecentlyDragged,
  };
}

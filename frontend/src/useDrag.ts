import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";

/** Moves less than this are a tap. */
const THRESHOLD = 6;
/** This close to the top or bottom of the screen, the page scrolls along. */
const EDGE = 110;

export interface DragHandle {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
}

/** What scrolls the page. Inside Home Assistant that can be another element. */
function scrollerOf(element: Element): Element {
  let node: Node | null = element;
  while (node) {
    if (
      node instanceof Element &&
      node.scrollHeight > node.clientHeight &&
      /auto|scroll/.test(getComputedStyle(node).overflowY)
    ) {
      return node;
    }
    node = node instanceof ShadowRoot ? node.host : ((node as Element).assignedSlot ?? node.parentNode);
  }
  return document.scrollingElement ?? document.documentElement;
}

/**
 * Drag rows from one target to another with a finger or a mouse. The browser has drag
 * and drop too, but that does not work with a finger.
 */
export function useDrag(onDrop: (id: string, target: string) => void) {
  const [id, setId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const targets = useRef(new Map<string, HTMLElement>());
  const ghost = useRef<HTMLDivElement>(null);
  const start = useRef<{ id: string; y: number } | null>(null);
  const pointerY = useRef(0);
  /** The handle, and where it was before the empty targets appeared. */
  const anchor = useRef<{ element: HTMLElement; top: number } | null>(null);

  const stop = () => {
    start.current = null;
    setId(null);
    setOver(null);
  };

  // Keep the row under the finger when targets appear above it.
  useLayoutEffect(() => {
    if (id !== null && anchor.current) {
      const { element, top } = anchor.current;
      scrollerOf(element).scrollTop += element.getBoundingClientRect().top - top;
    }
  }, [id]);

  useEffect(() => {
    if (id === null || !anchor.current) {
      return;
    }
    const scroller = scrollerOf(anchor.current.element);
    let frame = requestAnimationFrame(function step() {
      const y = pointerY.current;
      const speed = y < EDGE ? y - EDGE : Math.max(0, y - (window.innerHeight - EDGE));
      scroller.scrollTop += Math.max(-14, Math.min(14, speed / 6));
      if (ghost.current) {
        // Above the finger, so that it stays readable.
        ghost.current.style.transform = `translate(-50%, ${y - 64}px)`;
      }
      setOver(nearest(targets.current, y));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [id]);

  return {
    id,
    over,
    ghost,
    target: (key: string) => (element: HTMLElement | null) => {
      if (element) {
        targets.current.set(key, element);
      } else {
        targets.current.delete(key);
      }
    },
    handle: (rowId: string): DragHandle => ({
      onPointerDown: (event) => {
        if (event.isPrimary && event.button === 0) {
          event.currentTarget.setPointerCapture(event.pointerId);
          start.current = { id: rowId, y: event.clientY };
        }
      },
      onPointerMove: (event) => {
        if (start.current?.id !== rowId) {
          return;
        }
        pointerY.current = event.clientY;
        if (id === null && Math.abs(event.clientY - start.current.y) > THRESHOLD) {
          const element = event.currentTarget;
          anchor.current = { element, top: element.getBoundingClientRect().top };
          setId(rowId);
        }
      },
      onPointerUp: () => {
        if (id === rowId) {
          const target = nearest(targets.current, pointerY.current);
          if (target !== null) {
            onDrop(rowId, target);
          }
        }
        stop();
      },
      onPointerCancel: stop,
    }),
  };
}

function nearest(targets: ReadonlyMap<string, HTMLElement>, y: number): string | null {
  let best: string | null = null;
  let distance = Infinity;
  for (const [key, element] of targets) {
    const { top, bottom } = element.getBoundingClientRect();
    const away = Math.max(top - y, y - bottom, 0);
    if (away < distance) {
      best = key;
      distance = away;
    }
  }
  return best;
}

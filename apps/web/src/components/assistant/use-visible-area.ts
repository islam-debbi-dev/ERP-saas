import { useEffect, useState } from 'react';

/** How long after a field loses focus the keyboard is considered gone and the area re-read. */
export const KEYBOARD_SETTLE_MS = 300;

/** The part of the page above the keyboard, for a `position: fixed` element. */
export interface VisibleArea {
  top: number;
  height: number;
}

/**
 * The area left by the on-screen keyboard, which `100dvh` does not follow on iOS.
 *
 * Returns `null` (the CSS position applies) while the keyboard is closed, and the visual viewport
 * while it is open. `top` matters as much as `height`: to show a field at the bottom, iOS Safari
 * slides the visual viewport down over the page, and a panel fixed at `top: 0` goes out of the
 * screen with it. On iOS Safari the `resize` after the keyboard closes can be missed or arrive
 * with the old value, so the area is also re-read on `scroll` and shortly after `focusout`; when
 * the viewport is back to the full window it is dropped, never kept, so the panel cannot stay
 * short.
 */
export function useVisibleArea(active: boolean): VisibleArea | null {
  const [area, setArea] = useState<VisibleArea | null>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !viewport) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      const top = Math.max(0, viewport.offsetTop);
      const { height } = viewport;
      const full = height >= window.innerHeight - 1 && top < 1;
      setArea((prev) => {
        if (full) return null;
        return prev?.top === top && prev.height === height ? prev : { top, height };
      });
    };
    const afterFocusOut = () => {
      clearTimeout(timer);
      timer = setTimeout(update, KEYBOARD_SETTLE_MS);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    document.addEventListener('focusout', afterFocusOut);
    return () => {
      clearTimeout(timer);
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      document.removeEventListener('focusout', afterFocusOut);
    };
  }, [active]);
  // A closed panel keeps no area: it reopens at full size until the first read.
  return active ? area : null;
}

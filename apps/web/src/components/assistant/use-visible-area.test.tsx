import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEYBOARD_SETTLE_MS, useVisibleArea } from './use-visible-area';

/** The panel: its inline position is what the hook sets. */
function Sheet({ open }: { open: boolean }) {
  const area = useVisibleArea(open);
  return <div data-testid="sheet" style={area ?? undefined} />;
}

class FakeViewport extends EventTarget {
  height = 800;
  offsetTop = 0;
}

const FULL = 800;
let viewport: FakeViewport;

function setViewport(height: number, event?: 'resize' | 'scroll') {
  viewport.height = height;
  if (event) act(() => void viewport.dispatchEvent(new Event(event)));
}

beforeEach(() => {
  viewport = new FakeViewport();
  viewport.height = FULL;
  Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: FULL, configurable: true });
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
});

const sheet = () => screen.getByTestId('sheet');

describe('useVisibleArea', () => {
  it('leaves the height to CSS while the keyboard is closed', () => {
    render(<Sheet open />);
    expect(sheet().style.height).toBe('');
  });

  it('follows the keyboard and clears the height when it closes (resize)', () => {
    render(<Sheet open />);
    setViewport(400, 'resize');
    expect(sheet().style.height).toBe('400px');
    setViewport(FULL, 'resize');
    expect(sheet().style.height).toBe('');
  });

  it('follows the viewport iOS slides down to show the field, then goes back to the top', () => {
    render(<Sheet open />);
    setViewport(400, 'resize');
    expect(sheet().style.top).toBe('0px');
    viewport.offsetTop = 330;
    setViewport(400, 'scroll');
    expect(sheet().style.top).toBe('330px');
    expect(sheet().style.height).toBe('400px');
    viewport.offsetTop = 0;
    setViewport(FULL, 'resize');
    expect(sheet().style.top).toBe('');
    expect(sheet().style.height).toBe('');
  });

  it('stays on screen when the window height shrinks with the keyboard', () => {
    render(<Sheet open />);
    Object.defineProperty(window, 'innerHeight', { value: 400, configurable: true });
    viewport.offsetTop = 330;
    setViewport(400, 'scroll');
    expect(sheet().style.top).toBe('330px');
  });

  it('clears the height when only a scroll event comes back (missed resize)', () => {
    render(<Sheet open />);
    setViewport(400, 'resize');
    setViewport(FULL, 'scroll');
    expect(sheet().style.height).toBe('');
  });

  it('re-reads after focusout when no event comes at all', () => {
    render(<Sheet open />);
    setViewport(400, 'resize');
    expect(sheet().style.height).toBe('400px');
    // iOS Safari: the keyboard is gone, the viewport said nothing.
    setViewport(FULL);
    act(() => void document.dispatchEvent(new Event('focusout')));
    expect(sheet().style.height).toBe('400px');
    act(() => void vi.advanceTimersByTime(KEYBOARD_SETTLE_MS));
    expect(sheet().style.height).toBe('');
  });

  it('keeps no height while closed, and stops listening', () => {
    const { rerender, unmount } = render(<Sheet open />);
    setViewport(400, 'resize');
    rerender(<Sheet open={false} />);
    expect(sheet().style.height).toBe('');
    unmount();
    expect(() => viewport.dispatchEvent(new Event('resize'))).not.toThrow();
  });
});

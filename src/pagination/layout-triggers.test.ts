import type { EditorView } from 'prosemirror-view';
import { describe, expect, it, vi } from 'vitest';
import { appendElement } from '../../test/elements.js';
import { awaitReady, frameIn, settleEdits } from './layout-triggers.js';

describe('what the layout waits for', () => {
  it('DOCE-PAGINATION-5.6 waits for what the measurements wait for, loaded or failed', async () => {
    const settled: string[] = [];
    expect(awaitReady(undefined, () => settled.push('none')).waiting()).toBe(false);
    const loaded = awaitReady(Promise.resolve(), () => settled.push('loaded'));
    const failed = awaitReady(Promise.reject(new Error('offline')), () => settled.push('failed'));
    expect([loaded.waiting(), failed.waiting()]).toEqual([true, true]);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect([loaded.waiting(), failed.waiting()]).toEqual([false, false]);
    expect(settled).toEqual(['loaded', 'failed']);
  });
});

const run = () => undefined;

describe('layout schedule', () => {
  it("DOCE-PAGINATION-5.12 lays out on the next frame of the element's window, unless cancelled", () => {
    const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(7);
    const cancelled = vi.spyOn(window, 'cancelAnimationFrame').mockReturnValue();
    try {
      frameIn(document.createElement('div'))(run)();
      expect(frame).toHaveBeenCalledWith(run);
      expect(cancelled).toHaveBeenCalledWith(7);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('settling edits', () => {
  it.each([
    [10, 'dragend'],
    [10, 'drop'],
    [10, 'blur'],
    [0, 'mouseup'],
  ] as const)(
    'DOCE-PAGINATION-7.1 with settle=%i lays out the edits when a press ends with %s',
    (settle, ending) => {
      vi.useFakeTimers();
      let time = 0;
      vi.spyOn(window.performance, 'now').mockImplementation(() => time);
      try {
        const request = vi.fn();
        const element = appendElement(document.body, 'div');
        const edits = settleEdits({ element, settle }, request);
        const dom = appendElement(document.body, 'div');
        const stop = edits.watch({ dom } as unknown as EditorView);
        dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        edits.request();
        expect(edits.waiting()).toBe(true);
        time += 100;
        vi.advanceTimersByTime(100);
        expect(request).not.toHaveBeenCalled();
        const target = ending === 'blur' ? window : dom;
        target.dispatchEvent(new Event(ending, { bubbles: true }));
        expect(request).toHaveBeenCalledOnce();
        expect(edits.waiting()).toBe(false);
        stop();
      } finally {
        vi.useRealTimers();
        vi.restoreAllMocks();
      }
    },
  );
});

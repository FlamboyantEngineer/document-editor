import { act, render, waitFor } from '@testing-library/react';
import { undo } from 'prosemirror-history';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Harness, host } from '../../../test/comment-fixtures.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import type { DocumentEditorHandle } from '../document-editor/editor-handle.js';

installEditorDom();

// The stored target of the open thread, on "blue".
async function storedTarget(store: ReturnType<typeof host>) {
  const listed = await store.comments?.list('doc');
  return listed?.ok ? listed.value.find((each) => each.id === 'open')?.target : undefined;
}

describe('Targets written back', () => {
  it('DOCE-COMMENTS-1.14 writes a thread’s target back to the store once its text moved', async () => {
    const store = host();
    const handle = createRef<DocumentEditorHandle>();
    render(<Harness host={store} handleRef={handle} />);
    // A thread stored without a target gets the one its anchor describes.
    await waitFor(async () =>
      expect(await storedTarget(store)).toEqual({
        quote: 'blue',
        ranges: [{ element: 'p1', start: 6, end: 10, text: 'blue' }],
      }),
    );
    act(() => {
      handle.current?.run((state, dispatch) => {
        let at = 0;
        state.doc.descendants((node, pos) => {
          if (node.isText && !at) at = pos;
          return !at;
        });
        dispatch?.(state.tr.insertText('Very ', at));
        return true;
      });
    });
    await waitFor(async () =>
      expect((await storedTarget(store))?.ranges).toEqual([
        { element: 'p1', start: 11, end: 15, text: 'blue' },
      ]),
    );
  });

  it('DOCE-COMMENTS-1.14 writes matching thread targets to each store independently', async () => {
    const first = host();
    const second = host();
    const { rerender } = render(<Harness host={first} />);
    await waitFor(async () => expect(await storedTarget(first)).toBeDefined(), { timeout: 3000 });
    rerender(<Harness host={second} />);
    await waitFor(async () => expect(await storedTarget(second)).toBeDefined(), { timeout: 3000 });
  });

  it('DOCE-COMMENTS-1.14 retries a refused target after the text returns to its stored position and moves again', async () => {
    const store = host();
    const original = store.comments;
    if (!original?.update) throw new Error('No update service.');
    const save = original.update.bind(original);
    let refuse = false;
    const update = vi.fn<typeof save>((id, threadId, fields) =>
      refuse
        ? Promise.resolve({ ok: false, error: { kind: 'unavailable' } })
        : save(id, threadId, fields),
    );
    const handle = createRef<DocumentEditorHandle>();
    vi.useFakeTimers();
    try {
      render(<Harness host={{ ...store, comments: { ...original, update } }} handleRef={handle} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      const pause = () =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(850);
        });
      await pause();
      expect(await storedTarget(store)).toBeDefined();
      refuse = true;
      update.mockClear();
      const prefix = (add: boolean) =>
        act(() => {
          handle.current?.run((state, dispatch) => {
            const pos = state.selection.from;
            dispatch?.(add ? state.tr.insertText('!', pos) : state.tr.delete(pos - 1, pos));
            return true;
          });
        });
      prefix(true);
      await pause();
      prefix(false);
      await pause();
      prefix(true);
      await pause();
      expect(update.mock.calls.filter(([, id]) => id === 'open')).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('DOCE-COMMENTS-2.44 stores a thread whose text is deleted without a place, and its place again on undo', async () => {
    const store = host();
    const handle = createRef<DocumentEditorHandle>();
    render(<Harness host={store} handleRef={handle} />);
    const placed = { quote: 'blue', ranges: [{ element: 'p1', start: 6, end: 10, text: 'blue' }] };
    await waitFor(async () => expect(await storedTarget(store)).toEqual(placed));
    act(() => {
      handle.current?.run((state, dispatch) => {
        let at = -1;
        state.doc.descendants((node, pos) => {
          if (at < 0 && node.isText && node.text === 'blue') at = pos;
          return at < 0;
        });
        dispatch?.(state.tr.delete(at, at + 4));
        return true;
      });
    });
    await waitFor(async () =>
      expect(await storedTarget(store)).toEqual({ quote: 'blue', ranges: [] }),
    );
    act(() => {
      handle.current?.run(undo);
    });
    await waitFor(async () => expect(await storedTarget(store)).toEqual(placed));
  });

  it('DOCE-COMMENTS-1.14 writes nothing back for a reader who may not edit', async () => {
    const store = host();
    render(<Harness host={store} editable={false} />);
    await new Promise((resolve) => {
      setTimeout(resolve, 1000);
    });
    expect(await storedTarget(store)).toBeUndefined();
  });
});

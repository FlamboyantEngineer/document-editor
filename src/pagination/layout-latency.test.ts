import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { parseMarkup } from '../../test/document-markup.js';
import { isLayoutNowRequested, requestLayoutNow } from './layout-latency.js';

const state = () => EditorState.create({ doc: parseMarkup('<p>One</p><p>Two</p>') });

describe('layout latency', () => {
  it('DOCE-PAGINATION-5.7 lays out at once after anything but typing in one textblock', () => {
    expect(isLayoutNowRequested(state().tr.insertText('x', 2))).toBe(false);
    expect(isLayoutNowRequested(state().tr.delete(1, 2))).toBe(false);
    expect(isLayoutNowRequested(state().tr)).toBe(false);
    expect(isLayoutNowRequested(state().tr.split(2))).toBe(true);
    expect(isLayoutNowRequested(state().tr.delete(2, 7))).toBe(true);
    expect(isLayoutNowRequested(state().tr.insertText('x', 2).setMeta('uiEvent', 'paste'))).toBe(
      true,
    );
    expect(isLayoutNowRequested(requestLayoutNow(state().tr))).toBe(true);
  });
});

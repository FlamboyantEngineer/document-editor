import { describe, expect, it } from 'vitest';
import { followsLink } from './link-follow.js';

const click = (init: MouseEventInit = {}) => new MouseEvent('click', init);

describe('following a link', () => {
  it('DOCE-EDITOR-3.10 follows any link on a click in a read document, and on a Ctrl or Cmd click in an edited one', () => {
    const read = { editable: false };
    const edited = { editable: true };
    expect(followsLink(read, click())).toBe(true);
    expect(followsLink(read, click({ ctrlKey: true }))).toBe(true);
    expect(followsLink(edited, click())).toBe(false);
    expect(followsLink(edited, click({ ctrlKey: true }))).toBe(true);
    expect(followsLink(edited, click({ metaKey: true }))).toBe(true);
    // Shift and Alt extend or adjust the selection; other buttons are not a follow.
    for (const view of [read, edited]) {
      expect(followsLink(view, click({ shiftKey: true, ctrlKey: true }))).toBe(false);
      expect(followsLink(view, click({ altKey: true, metaKey: true }))).toBe(false);
      expect(followsLink(view, click({ button: 2, ctrlKey: true }))).toBe(false);
    }
  });
});

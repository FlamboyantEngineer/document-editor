import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { heldEngine } from '../../test/pages-fixtures.js';
import { mount, positionOf } from '../../test/projection-fixtures.js';
import { BASE_TEMPLATE, readDocumentFile, type StoredNode } from '../model/index.js';
import { isMissing } from '../utils/value-guards.js';
import { createPagesTextEngine } from './text-engine.js';

const line = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

// A list of sixty one-line items, long enough to be split across pages.
function listState(): EditorState {
  const list: StoredNode = {
    type: 'bulletList',
    content: Array.from({ length: 60 }, (_, index) => ({
      type: 'listItem',
      content: [line(`Item ${String(index)}`)],
    })),
  };
  const { doc } = readDocumentFile(
    { formatVersion: 1, sections: [{ content: [line('Before'), list, line('After')] }] },
    documentSchema,
  );
  return EditorState.create({ doc });
}

// The text of the last item of the list's first part on the pages.
function firstPartEnd(doc: ProseMirrorNode): string {
  let found = '';
  doc.descendants((node) => {
    if (found || node.type.name !== 'bullet_list') return !found;
    if (!isMissing(node.attrs.splitPartIndex) && node.lastChild) found = node.lastChild.textContent;
    return false;
  });
  return found;
}

describe('typing at a text block’s edge inside a split block', () => {
  beforeEach(() => {
    installFakeCanvas();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('DOCE-PAGINATION-7.31 keeps the map at a line’s end inside a part, and builds it again at the part’s edge', () => {
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const { projection, drain } = mount({
      textEngine: heldEngine(engine),
      state: listState(),
      pageHeight: 300,
      settle: 150,
    });
    drain();
    const { view } = projection;
    const typeAtEnd = (text: string) => {
      const at = positionOf(view.state.doc, text) + text.length;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
      view.dispatch(view.state.tr.insertText('x', at));
    };
    // The end of an item's text in the middle of a later part is one place on the pages: the map
    // follows the letter typed there.
    const laidOut = projection.map.length;
    typeAtEnd('Item 45');
    const followed = projection.map.length;
    expect(followed).toBeGreaterThan(laidOut);
    const typed = projection.state.doc.textContent;
    expect(typed).toContain('Item 45x');
    // The last item of the first part ends where the next part starts: the map is built again.
    const end = firstPartEnd(view.state.doc);
    expect(end).not.toBe('');
    typeAtEnd(end);
    expect(projection.map.length).toBeLessThan(followed);
    const ended = projection.state.doc.textContent;
    expect(ended).toContain(`${end}x`);
    engine.destroy();
  });
});

// An edit the browser made on the pages that the canonical state refuses whole, as the edit lock
// refuses one (DOCE-PAGINATION-7.30): the pages go back to the ones laid out from the canonical
// document, not to the browser's change mirrored back.

import { Plugin } from 'prosemirror-state';
import { afterEach, describe, expect, it } from 'vitest';
import {
  canonicalState,
  mount,
  pageCount,
  positionOf,
  textOf,
} from '../../test/projection-fixtures.js';

afterEach(() => {
  document.body.replaceChildren();
});

// A canonical plugin that refuses every change of the document, as a lock over all of it would.
const refusing = new Plugin({ filterTransaction: (tr) => !tr.docChanged });

describe('an edit on the pages the canonical state refuses', () => {
  it('DOCE-PAGINATION-7.30 draws the pages laid out from the canonical document again', () => {
    const { projection, drain } = mount({ state: canonicalState([refusing]) });
    drain();
    const { view } = projection;
    const laidOut = view.state.doc;
    const before = projection.state;
    // The browser deletes from inside the first paragraph to inside the second, as composing over
    // the selection does before the edit reaches the canonical state.
    const from = positionOf(laidOut, 'one');
    const to = positionOf(laidOut, 'two');
    view.dispatch(view.state.tr.delete(from, to));
    expect(projection.state).toBe(before);
    expect(view.state.doc).toBe(laidOut);
    expect(pageCount(view.state.doc)).toBe(3);
    expect(textOf(view.state.doc)).toBe(textOf(laidOut));
    expect(projection.stats().refused).toBe(1);
    drain();
    expect(view.state.doc).toBe(laidOut);
  });
});

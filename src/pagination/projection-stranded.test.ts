// The pages of a document that two writers' changes at once left with a footnote entry without its
// marker, or with a table whose rows differ in length, as the change arrives from elsewhere.

import type { Node } from 'prosemirror-model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { footnoteState, note, paragraph, text, textPos } from '../../test/footnote-fixtures.js';
import { heldEngine } from '../../test/pages-fixtures.js';
import { edit, mount } from '../../test/projection-fixtures.js';
import { markRemote } from '../engine/transaction-kind.js';
import { BASE_TEMPLATE, type StoredNode } from '../model/index.js';
import { createPagesTextEngine } from './text-engine.js';

beforeEach(() => {
  installFakeCanvas();
});

afterEach(() => {
  document.body.replaceChildren();
});

// Each page's footnote entries as drawn: the number its view gives, if any, and the text.
function drawnEntries(root: Element): string[][] {
  return [...root.querySelectorAll('.pm-page')].map((page) =>
    [...page.querySelectorAll('.pm-footnote-entry')].map((entry) => {
      const number = entry.querySelector('.pm-footnote-entry-number')?.textContent ?? '';
      return `${number}|${entry.textContent?.slice(number.length) ?? ''}`;
    }),
  );
}

function withPages<T>(
  state: ReturnType<typeof footnoteState>,
  read: (pages: ReturnType<typeof mount>) => T,
) {
  const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
  const mounted = mount({ state, textEngine: heldEngine(engine) });
  try {
    return read(mounted);
  } finally {
    mounted.projection.destroy();
    engine.destroy();
  }
}

const notes = () =>
  footnoteState([
    paragraph(text('Alpha '), note('n1', 'First note')),
    { type: 'pageBreak' },
    paragraph(text('Beta '), note('n2', 'Second note'), text(' gamma')),
    paragraph(text('Delta')),
  ]);

describe('a footnote entry without its marker', () => {
  it('DOCE-PAGINATION-7.29 draws it without a number on its section’s first page, as a fresh layout does', () => {
    let after: ReturnType<typeof notes> | null = null;
    const drawn = withPages(notes(), ({ projection, drain }) => {
      expect(drawnEntries(projection.view.dom)).toEqual([['1|First note'], ['2|Second note']]);
      const at = textPos(projection.state, ' gamma') - 1;
      edit(projection, (state) => markRemote(state.tr.delete(at, at + 1)));
      drain();
      after = projection.state;
      return drawnEntries(projection.view.dom);
    });
    expect(drawn).toEqual([['1|First note', '|Second note'], []]);
    if (!after) throw new Error('No state');
    expect(withPages(after, ({ projection }) => drawnEntries(projection.view.dom))).toEqual(drawn);
  });

  it('DOCE-PAGINATION-7.29 draws no entry left empty without its marker', () => {
    const state = footnoteState([
      paragraph(text('Alpha '), note('n1', 'First note'), text(' Beta '), {
        type: 'footnote',
        attrs: { id: 'n2' },
        content: [],
      }),
    ]);
    const drawn = withPages(state, ({ projection, drain }) => {
      const at = textPos(projection.state, ' Beta ') + ' Beta '.length;
      edit(projection, (each) => markRemote(each.tr.delete(at, at + 1)));
      drain();
      return drawnEntries(projection.view.dom);
    });
    expect(drawn).toEqual([['1|First note']]);
  });
});

const cell = (value: string): StoredNode => ({
  type: 'tableCell',
  content: [{ type: 'paragraph', content: value ? [{ type: 'text', text: value }] : [] }],
});
const row = (...values: string[]): StoredNode => ({ type: 'tableRow', content: values.map(cell) });

describe('a table that arrives uneven', () => {
  it('DOCE-TABLES-1.8 draws every row of it on the pages', () => {
    const even = footnoteState([
      paragraph(text('Alpha')),
      { type: 'table', content: [row('H1', 'H2', 'H3'), row('a1', 'a2', 'a3')] },
    ]);
    const rows = withPages(even, ({ projection, drain }) => {
      const table = (state: typeof even) => {
        let found: { node: Node; pos: number } | null = null;
        state.doc.descendants((node, pos) => {
          if (node.type.name === 'table') found = { node, pos };
          return !found;
        });
        if (!found) throw new Error('No table');
        return found as { node: Node; pos: number };
      };
      const { node, pos } = table(projection.state);
      const extra = node
        .child(1)
        .copy(node.child(1).content.cut(0, node.child(1).child(0).nodeSize));
      edit(projection, (state) => markRemote(state.tr.insert(pos + node.nodeSize - 1, extra)));
      drain();
      return [...projection.view.dom.querySelectorAll('tr')].map((each) => each.children.length);
    });
    expect(rows).toEqual([3, 3, 1]);
  });
});

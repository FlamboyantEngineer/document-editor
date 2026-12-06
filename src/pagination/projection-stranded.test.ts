// The pages of a document that two writers' changes at once left with a footnote entry without its
// marker, or with a table whose rows differ in length, as the change arrives from elsewhere.

import type { Node } from 'prosemirror-model';
import { type EditorState, TextSelection } from 'prosemirror-state';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { footnoteState, note, paragraph, text, textPos } from '../../test/footnote-fixtures.js';
import { heldEngine } from '../../test/pages-fixtures.js';
import { edit, mount } from '../../test/projection-fixtures.js';
import { markRemote } from '../engine/transaction-kind.js';
import { BASE_TEMPLATE, projectDocument, type StoredNode } from '../model/index.js';
import { createProjectionMap } from './projection-map.js';
import { projectionSelection } from './selection-mirror.js';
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

// The first table of a state's document, and where it starts.
function tableIn(state: EditorState): { node: Node; pos: number } {
  let found: { node: Node; pos: number } | null = null;
  state.doc.descendants((node, pos) => {
    if (!found && node.type.name === 'table') found = { node, pos };
    return !found;
  });
  if (!found) throw new Error('No table');
  return found;
}

describe('a footnote entry without its marker', () => {
  it('DOCE-PAGINATION-7.29 draws no entry for a footnote no marker cites, as a fresh layout of the document does', () => {
    let after: ReturnType<typeof notes> | null = null;
    const drawn = withPages(notes(), ({ projection, drain }) => {
      expect(drawnEntries(projection.view.dom)).toEqual([['1|First note'], ['2|Second note']]);
      const at = textPos(projection.state, ' gamma') - 1;
      edit(projection, (state) => markRemote(state.tr.delete(at, at + 1)));
      drain();
      after = projection.state;
      return drawnEntries(projection.view.dom);
    });
    expect(drawn).toEqual([['1|First note'], []]);
    if (!after) throw new Error('No state');
    expect(withPages(after, ({ projection }) => drawnEntries(projection.view.dom))).toEqual(drawn);
  });

  it('DOCE-PAGINATION-7.29 maps a caret inside such an entry to no place of the pages, without an error', () => {
    const state = footnoteState([
      paragraph(text('Alpha '), note('n1', 'First note'), text(' Beta')),
      paragraph(text('Gamma '), note('n2', 'Second note, which runs on')),
    ]);
    let marker = -1;
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'footnote_reference' && node.attrs.footnoteId === 'n2') marker = pos;
    });
    const canonical = state.apply(markRemote(state.tr.delete(marker, marker + 1))).doc;
    const blocks: Node[] = [];
    canonical.descendants((node) => {
      if (node.type.name !== 'page_content') return true;
      node.forEach((block) => blocks.push(block));
      return false;
    });
    const projection = projectDocument(canonical, [[blocks]]);
    const map = createProjectionMap(projection);
    let inEntry = -1;
    canonical.descendants((node, pos) => {
      if (node.type.name === 'footnote_entry' && node.attrs.footnoteId === 'n2') inEntry = pos + 21;
    });
    expect(inEntry).toBeGreaterThan(projection.content.size);
    expect(map.toProjection(inEntry, 1)).toBeNull();
    const caret = TextSelection.create(canonical, inEntry);
    const near = TextSelection.atStart(projection);
    expect(projectionSelection(map, caret, near).head).toBe(near.head);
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
      const { node, pos } = tableIn(projection.state);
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

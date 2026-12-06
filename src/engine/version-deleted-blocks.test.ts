import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { isProseMirrorNode } from '../../test/decorations.js';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { isNumber } from '../utils/value-guards.js';
import { specValue } from './decoration-spec.js';
import { compareVersions } from './version-compare.js';
import { createVersionChangeDecorations } from './version-decorations.js';

const paragraph = (id: string, value: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: value ? [{ type: 'text', text: value }] : [],
});
const heading = (id: string, value: string): StoredNode => ({
  type: 'heading',
  attrs: { id, level: 1 },
  content: [{ type: 'text', text: value }],
});
const item = (id: string, ...values: string[]): StoredNode => ({
  type: 'listItem',
  attrs: { id: `i${id}` },
  content: values.map((value, index) => paragraph(`q${id}${String(index)}`, value)),
});
const list = (id: string, ...items: StoredNode[]): StoredNode => ({
  type: 'bulletList',
  attrs: { id },
  content: items,
});
const row = (id: string, a: string, b: string): StoredNode => ({
  type: 'tableRow',
  attrs: { id: `r${id}` },
  content: [a, b].map((value, index) => ({
    type: 'tableCell',
    attrs: { id: `c${id}${String(index)}` },
    content: [paragraph(`p${id}${String(index)}`, value)],
  })),
});
const table = (id: string, ...rows: StoredNode[]): StoredNode => ({
  type: 'table',
  attrs: { id },
  content: rows,
});
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

// What each deleted block shows: the newer node it shows in, the nodes it shows and their text.
function shownBetween(older: ProseMirrorNode, newer: ProseMirrorNode) {
  const shown = compareVersions(older, newer).flatMap((change) =>
    change.kind === 'deletion' && change.shown ? [change.shown] : [],
  );
  return [...new Set(shown)].map(({ pos, content }) => {
    const nodes: string[] = [];
    content.forEach((node) => nodes.push(`${node.type.name}: ${node.textContent}`));
    return { in: newer.resolve(pos).parent.type.name, nodes };
  });
}

const kept = paragraph('a0000009', 'Kept after');

const merged = (id: string, value: string, at: 'first' | 'last'): StoredNode => {
  const wide: StoredNode = {
    type: 'tableCell',
    attrs: { id: `c${id}${at === 'first' ? '0' : '1'}`, colspan: 2 },
    content: [paragraph(`p${id}${at === 'first' ? '0' : '1'}`, value)],
  };
  return { type: 'tableRow', attrs: { id: `r${id}` }, content: [wide] };
};

describe('deleted blocks between blocks', () => {
  it('DOCE-VERSIONS-1.3 shows a deleted paragraph or heading between blocks, of its kind', () => {
    const newer = read(heading('h0000001', 'Scope'), kept);
    const older = read(
      paragraph('a0000001', 'Gone first'),
      heading('h0000001', 'Scope'),
      heading('h0000002', 'Gone heading'),
      kept,
    );
    expect(shownBetween(older, newer)).toEqual([
      { in: 'page_content', nodes: ['paragraph: Gone first'] },
      { in: 'page_content', nodes: ['heading: Gone heading'] },
    ]);
    // Before the kept heading, never inside it.
    const [first] = compareVersions(older, newer);
    expect(first?.shown?.pos).toBe(first?.at?.from);
  });

  it('DOCE-VERSIONS-1.3 shows a deleted list item in its list, beside the item kept', () => {
    const older = read(
      list('l0000001', item('1', 'One'), item('2', 'Two'), item('3', 'Three')),
      kept,
    );
    // In the middle: in the list, before the next item.
    const middle = read(list('l0000001', item('1', 'One'), item('3', 'Three')), kept);
    expect(shownBetween(older, middle)).toEqual([{ in: 'bullet_list', nodes: ['list_item: Two'] }]);
    // Last: in the list, after the item before it, not before the paragraph after the list.
    const last = read(list('l0000001', item('1', 'One'), item('2', 'Two')), kept);
    expect(shownBetween(older, last)).toEqual([{ in: 'bullet_list', nodes: ['list_item: Three'] }]);
    // The whole list: the list, between blocks.
    expect(shownBetween(older, read(kept))).toEqual([
      { in: 'page_content', nodes: ['bullet_list: OneTwoThree'] },
    ]);
  });

  it('DOCE-VERSIONS-1.3 shows a deleted item of a list gone in a list of its own', () => {
    const older = read(list('l0000001', item('1', 'One')), kept);
    const newer = read(paragraph('a0000008', 'Other'), kept);
    expect(shownBetween(older, newer)).toEqual([
      { in: 'page_content', nodes: ['bullet_list: One'] },
    ]);
  });

  it('DOCE-VERSIONS-1.3 shows one item of several paragraphs once, for each of its deletions', () => {
    const older = read(list('l0000001', item('1', 'One'), item('2', 'Two a', 'Two b')), kept);
    const newer = read(list('l0000001', item('1', 'One')), kept);
    const changes = compareVersions(older, newer);
    expect(changes.map((change) => change.kind)).toEqual(['deletion', 'deletion']);
    expect(changes[0]?.shown).toBe(changes[1]?.shown);
    expect(shownBetween(older, newer)).toEqual([
      { in: 'bullet_list', nodes: ['list_item: Two aTwo b'] },
    ]);
  });

  it('DOCE-VERSIONS-1.3 shows a deleted table row in its table, the last one too', () => {
    const older = read(
      table(
        't0000001',
        row('1', 'Fruit', 'Colour'),
        row('2', 'Apple', 'Red'),
        row('3', 'Lime', 'Green'),
      ),
      kept,
    );
    const middle = read(
      table('t0000001', row('1', 'Fruit', 'Colour'), row('3', 'Lime', 'Green')),
      kept,
    );
    expect(shownBetween(older, middle)).toEqual([{ in: 'table', nodes: ['table_row: AppleRed'] }]);
    const last = read(
      table('t0000001', row('1', 'Fruit', 'Colour'), row('2', 'Apple', 'Red')),
      kept,
    );
    expect(shownBetween(older, last)).toEqual([{ in: 'table', nodes: ['table_row: LimeGreen'] }]);
  });

  it('DOCE-VERSIONS-1.3 shows a cell merged away inside the cell that took its place', () => {
    const older = read(
      table('t0000001', row('1', 'Fruit', 'Colour'), row('2', 'Apple', 'Red')),
      kept,
    );
    // The second cell merged into the first: its text shows in the first, after its own.
    const left = read(
      table('t0000001', row('1', 'Fruit', 'Colour'), merged('2', 'Apple', 'first')),
      kept,
    );
    expect(shownBetween(older, left)).toEqual([{ in: 'table_cell', nodes: ['paragraph: Red'] }]);
    const [shown] = compareVersions(older, left).flatMap((change) =>
      change.shown ? [change.shown] : [],
    );
    expect(left.resolve(shown?.pos ?? 0).parent.attrs.dataId).toBe('c20');
    expect(left.resolve(shown?.pos ?? 0).nodeBefore?.textContent).toBe('Apple');
    // The first cell merged into the second: its text shows in the second, before its own.
    const right = read(
      table('t0000001', row('1', 'Fruit', 'Colour'), merged('2', 'Red', 'last')),
      kept,
    );
    expect(shownBetween(older, right)).toEqual([{ in: 'table_cell', nodes: ['paragraph: Apple'] }]);
  });

  it('DOCE-VERSIONS-1.3 DOCE-VERSIONS-2.7 shows everything deleted after the one new block, in order', () => {
    const older = read(heading('h0000001', 'Title'), paragraph('a0000001', 'Body'));
    const newer = read(paragraph('z0000001', ''));
    expect(shownBetween(older, newer)).toEqual([
      { in: 'page_content', nodes: ['heading: Title'] },
      { in: 'page_content', nodes: ['paragraph: Body'] },
    ]);
    // Drawn as widgets of their own, in that order, after the new block.
    const widgets = createVersionChangeDecorations(newer, compareVersions(older, newer))
      .find()
      .flatMap((decoration) => {
        const deletedBlock = specValue(decoration, 'deletedBlock', isProseMirrorNode);
        const side = specValue(decoration, 'side', isNumber);
        return deletedBlock ? [[deletedBlock.type.name, side, decoration.from]] : [];
      });
    const end = compareVersions(older, newer).find((change) => change.kind === 'insertion')
      ?.parts[0]?.to;
    expect(widgets).toEqual([
      ['heading', -1000, end],
      ['paragraph', -999, end],
    ]);
  });

  it('DOCE-VERSIONS-1.3 leaves review marks out of a deleted block', () => {
    const plain = read(paragraph('a0000001', 'Remarked'), kept);
    const { comment_highlight: highlight } = documentSchema.marks;
    if (!highlight) throw new Error('no comment mark');
    const state = EditorState.create({ doc: plain });
    const older = state.apply(
      state.tr.addMark(1, plain.content.size - 1, highlight.create({ id: 'k1' })),
    ).doc;
    const shown = compareVersions(older, read(kept)).find((change) => change.shown)?.shown;
    const marks: string[] = [];
    shown?.content.descendants((node) => {
      marks.push(...node.marks.map((mark) => mark.type.name));
    });
    expect(shown?.content.textBetween(0, shown.content.size)).toBe('Remarked');
    expect(marks).toEqual([]);
  });
});

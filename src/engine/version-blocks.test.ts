import type { Decoration } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { decorationAttrsIfAny } from '../../test/decorations.js';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import { specValue } from './decoration-spec.js';
import { diffText } from './text-diff.js';
import { compareVersions } from './version-compare.js';
import { createVersionChangeDecorations } from './version-decorations.js';
import { countVersionChanges } from './version-scope.js';
import { wholeTables } from './version-tables.js';

const paragraph = (id: string, value: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: value ? [{ type: 'text', text: value }] : [],
});
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

// A node or inline decoration's attributes (ProseMirror keeps them on its type), or a widget's key.
const drawn = (decoration: Decoration) =>
  decorationAttrsIfAny(decoration) ?? String(specValue(decoration, 'key', isString));

describe('blocks that moved', () => {
  const one = paragraph('a0000001', 'One stays');
  const two = paragraph('a0000002', 'Two stays');
  const four = paragraph('a0000004', 'Four stays');
  const older = read(one, two, paragraph('a0000003', 'Three words here'), four);
  const newer = read(paragraph('a0000003', 'Three different words'), one, two, four);
  const onlyMoved = read(paragraph('a0000003', 'Three words here'), one, two, four);

  it('DOCE-VERSIONS-1.2 DOCE-VERSIONS-2.6 tell a moved block whose text changed, and count it as both', () => {
    const changes = compareVersions(older, newer);
    expect(changes.map(({ kind, id, modified }) => [kind, id, modified])).toEqual([
      ['move', 'a0000003', true],
    ]);
    expect(changes[0]?.segments).toEqual(diffText('Three words here', 'Three different words'));
    expect(countVersionChanges(changes)).toMatchObject({ move: 1, modification: 1, total: 1 });
    // A block that only moved is no modification.
    const moved = compareVersions(older, onlyMoved);
    expect(moved.map(({ kind, modified }) => [kind, modified])).toEqual([['move', false]]);
    expect(countVersionChanges(moved)).toMatchObject({ move: 1, modification: 0 });
  });

  it('DOCE-VERSIONS-2.1 marks the words a moved block gained and lost, under its move bar', () => {
    const decorations = createVersionChangeDecorations(
      newer,
      compareVersions(older, newer),
      'markup',
    )
      .find()
      .map(drawn);
    expect(decorations).toEqual(
      expect.arrayContaining([
        { 'data-diff-change': 'move' },
        { 'data-diff-change': 'insertion', 'data-diff-line': 'modification' },
        expect.stringMatching(/^del-\d+-words$/),
        expect.stringMatching(/^del-\d+-here$/),
      ]),
    );
  });
});

const caption = (id: string, value: string): StoredNode => ({
  type: 'caption',
  attrs: { id },
  content: [{ type: 'text', text: value }],
});

const plain = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

const cell = (id: string, value: string): StoredNode => ({
  type: 'tableCell',
  attrs: { id: `c${id}` },
  content: [paragraph(`p${id}`, value)],
});

const captioned = (table: string, figure: string, code: string) =>
  read(
    {
      type: 'table',
      attrs: { id: 'a0000001' },
      content: [
        caption('b0000001', table),
        { type: 'tableRow', attrs: { id: 'a0000004' }, content: [cell('1', 'One')] },
      ],
    },
    {
      type: 'figure',
      attrs: {
        id: 'a0000002',
        src: 'data:image/png;base64,AA==',
        alt: 'Drawing',
        width: 30,
        height: 20,
      },
      content: [caption('b0000002', figure)],
    },
    {
      type: 'codeBlock',
      attrs: { id: 'a0000003' },
      content: [caption('b0000003', code), { type: 'text', text: 'run();' }],
    },
  );
const table = (id: string, ...rows: [string, string][]): StoredNode => ({
  type: 'table',
  attrs: { id },
  content: rows.map(([a, b], index) => ({
    type: 'tableRow',
    attrs: { id: `r${id}${String(index)}` },
    content: [cell(`${id}${String(index)}a`, a), cell(`${id}${String(index)}b`, b)],
  })),
});

const visits = (count: number) => {
  let reads = 0;
  const blocks = Array.from({ length: count }, (_, index) => {
    const id = String(index);
    return ['Caption', 'Left', 'Right'].map((text, at) => ({
      key: id + '-' + String(at),
      text,
      get table() {
        reads += 1;
        return { id, from: index, to: index + 1, row: at === 0 ? null : index };
      },
    }));
  }).flat();
  const inserted = wholeTables([], blocks).inserted;
  const deleted = wholeTables(blocks, []).deleted;
  expect(inserted.size).toBe(count);
  expect(inserted.get('0')).toBe('Caption\nLeft | Right');
  expect(deleted).toEqual(inserted);
  return reads;
};

describe('blocks without ids', () => {
  it('DOCE-VERSIONS-1.8 pairs blocks without ids only by their text, inside the same container', () => {
    const before = paragraph('a0000001', 'Before');
    const after = paragraph('a0000002', 'After');
    const older = read(before, table('t0000001', ['One', 'Two']), after);
    const newer = read(before, after, table('t0000002', ['Three', 'Four']));
    // The two tables' captions, empty and without ids, are not one caption that moved.
    expect(compareVersions(older, newer).map(({ kind }) => kind)).not.toContain('move');
    // Blocks without ids pair by the same text only: an edited one is another block.
    const kept = compareVersions(
      read(plain('Words that stay the same'), before),
      read(plain('Words that stay the same'), before),
    );
    expect(kept).toEqual([]);
    const edited = compareVersions(
      read(plain('Words that stay the same here'), before),
      read(plain('Words that stay the same there'), before),
    );
    expect(edited.map(({ kind }) => kind).sort()).toEqual(['deletion', 'insertion']);
  });
  it('DOCE-VERSIONS-1.8 compares a caption with the caption of the same id, however edited', () => {
    const older = captioned('Limits', 'The valve', 'Start');
    const newer = captioned('Limits of the valve', 'Seen from its side', 'How the pump starts');
    const changes = compareVersions(older, newer);
    expect(changes.map(({ kind, text }) => [kind, text])).toEqual([
      ['modification', 'Limits of the valve'],
      ['modification', 'Seen from its side'],
      ['modification', 'How the pump starts'],
    ]);
    expect(countVersionChanges(changes)).toMatchObject({ modification: 3, total: 3 });
  });
  it('DOCE-VERSIONS-1.13 counts a table row that moved whole as one move', () => {
    const rows: [string, string][] = [
      ['One', 'Two'],
      ['Three', 'Four'],
      ['Five', 'Six'],
    ];
    const older = read(table('a0000009', ...rows));
    // The third row moves first: its two cells are two moves of one row.
    const newer = read({
      type: 'table',
      attrs: { id: 'a0000009' },
      content: [2, 0, 1].map((index) => {
        const [a, b] = rows[index] ?? ['', ''];
        return {
          type: 'tableRow',
          attrs: { id: `ra0000009${String(index)}` },
          content: [cell(`a0000009${String(index)}a`, a), cell(`a0000009${String(index)}b`, b)],
        };
      }),
    });
    const changes = compareVersions(older, newer);
    expect(changes.map(({ kind, text }) => [kind, text])).toEqual([
      ['move', 'Five'],
      ['move', 'Six'],
    ]);
    expect(countVersionChanges(changes)).toMatchObject({ move: 1, total: 1 });
  });

  it('DOCE-VERSIONS-1.13 counts a code block that comes or goes with its caption once', () => {
    const before = paragraph('a0000001', 'Before');
    const after = paragraph('a0000002', 'After');
    const code: StoredNode = {
      type: 'codeBlock',
      attrs: { id: 'a0000003' },
      content: [caption('b0000003', 'Start'), { type: 'text', text: 'run();' }],
    };
    const deleted = compareVersions(read(before, code, after), read(before, after));
    expect(deleted.map(({ kind, text }) => [kind, text])).toEqual([
      ['deletion', 'Start'],
      ['deletion', 'run();'],
    ]);
    expect(countVersionChanges(deleted)).toMatchObject({ deletion: 1, total: 1 });
    const inserted = compareVersions(read(before, after), read(before, code, after));
    expect(countVersionChanges(inserted)).toMatchObject({ insertion: 1, total: 1 });
    // A caption deleted from a code block that stays counts on its own.
    const bare = {
      ...code,
      content: [
        { type: 'caption', attrs: { id: 'b0000003' } },
        { type: 'text', text: 'run();' },
      ],
    };
    const captionOnly = compareVersions(read(before, code, after), read(before, bare, after));
    expect(countVersionChanges(captionOnly)).toMatchObject({ total: 1 });
  });

  it('DOCE-VERSIONS-1.12 indexes repeated captions and cells in linear work', () => {
    const small = visits(100);
    expect(small).toBeGreaterThan(0);
    expect(visits(200)).toBeLessThanOrEqual(small * 2);
  });

  it('DOCE-VERSIONS-1.12 keeps adjacent tables in order in both directions', () => {
    const before = paragraph('a0000001', 'Before');
    const ids = Array.from({ length: 100 }, (_, index) => 't' + String(index).padStart(7, '0'));
    const older = read(before);
    const newer = read(before, ...ids.map((id) => table(id, [id, 'Repeated'])));
    const inserted = compareVersions(older, newer);
    const deleted = compareVersions(newer, older);
    for (const changes of [inserted, deleted]) {
      expect(changes.map(({ id, text, table }) => [id, text, table])).toEqual(
        ids.map((id) => [id, id + ' | Repeated', true]),
      );
    }
    expect(inserted.every((change) => change.kind === 'insertion')).toBe(true);
    expect(deleted.every((change) => change.kind === 'deletion')).toBe(true);
  });

  it('DOCE-VERSIONS-1.12 counts a table that comes or goes whole once', () => {
    const before = paragraph('a0000001', 'Before');
    const after = paragraph('a0000002', 'After');
    const older = read(before, table('t0000001', ['One', 'Two'], ['Three', 'Four']), after);
    const newer = read(before, after, table('t0000002', ['Five', 'Six']));
    const changes = compareVersions(older, newer);
    expect(changes.map(({ kind, id, text, table }) => [kind, id, text, table])).toEqual([
      ['deletion', 't0000001', 'One | Two\nThree | Four', true],
      ['insertion', 't0000002', 'Five | Six', true],
    ]);
    expect(countVersionChanges(changes)).toMatchObject({ insertion: 1, deletion: 1, total: 2 });
    // The insertion covers the whole table with its caption, for one bar beside it.
    const [part] = changes[1]?.parts ?? [];
    expect(newer.nodeAt(part?.from ?? -1)?.type.name).toBe('table_figure');
    expect(part?.to).toBe((part?.from ?? 0) + (newer.nodeAt(part?.from ?? 0)?.nodeSize ?? 0));
    // A table that keeps a block of the other version is compared block by block.
    const rows = compareVersions(older, read(before, table('t0000001', ['One', 'Two']), after));
    expect(rows.map(({ kind, table }) => [kind, table])).toEqual([
      ['deletion', undefined],
      ['deletion', undefined],
    ]);
  });
});

const noted = (note: string | null, after = ' and goes on.'): StoredNode => ({
  type: 'paragraph',
  attrs: { id: 'a0000001' },
  content: [
    { type: 'text', text: 'A sentence' },
    ...(note === null
      ? []
      : [
          {
            type: 'footnote',
            attrs: { id: 'fn000001' },
            content: [{ type: 'text', text: note }],
          },
        ]),
    { type: 'text', text: after },
  ],
});

describe('footnotes', () => {
  const other = paragraph('a0000002', 'Another paragraph.');

  it('DOCE-VERSIONS-1.11 compares a footnote as text of its own, its marking block modified', () => {
    const older = read(noted('The note about faults.'), other);
    const newer = read(noted('The note about faults and limits.'), other);
    const changes = compareVersions(older, newer);
    expect(changes.map(({ kind, id, note, text }) => [kind, id, note, text])).toEqual([
      ['modification', 'a0000001', undefined, 'A sentence￼ and goes on.'],
      ['modification', null, 'fn000001', 'The note about faults and limits.'],
    ]);
    expect(changes[1]?.segments.filter(({ kind }) => kind !== 'kept')).toEqual([
      { kind: 'inserted', text: ' and limits' },
    ]);
    // The footnote's change counts with its paragraph's.
    expect(countVersionChanges(changes)).toMatchObject({ modification: 1, total: 1 });
    // The words it gained are marked in the footnote area.
    const marked = createVersionChangeDecorations(newer, changes, 'markup')
      .find()
      .filter(({ from }) => from >= (changes[1]?.parts[0]?.from ?? Infinity))
      .map(drawn);
    expect(marked).toEqual(
      expect.arrayContaining([
        { 'data-diff-change': 'modification', 'data-diff-lines': 'kept' },
        { 'data-diff-change': 'insertion', 'data-diff-line': 'insertion' },
      ]),
    );
    expect(compareVersions(older, read(noted('The note about faults.'), other))).toEqual([]);
  });

  it('DOCE-VERSIONS-1.11 never places a deleted block among the footnotes', () => {
    const newer = read(noted('The note.'));
    const changes = compareVersions(read(noted('The note.'), other), newer);
    expect(changes.map(({ kind, id, at }) => [kind, id, at?.after])).toEqual([
      ['deletion', 'a0000002', true],
    ]);
    // Placed after the last block of the content, not after the footnote's entry.
    const at = changes[0]?.at?.from ?? -1;
    expect(newer.nodeAt(at)?.attrs.dataId).toBe('a0000001');
  });

  it("DOCE-VERSIONS-1.11 names a deleted footnote's text on its struck marker", () => {
    const older = read(noted('The note about faults.'), other);
    const newer = read(noted(null), other);
    const changes = compareVersions(older, newer);
    expect(changes.map(({ kind, id }) => [kind, id])).toEqual([['modification', 'a0000001']]);
    const titled = createVersionChangeDecorations(newer, changes, 'markup')
      .find()
      .map((decoration) => String(specValue(decoration, 'key', isString)))
      .filter((key) => key.endsWith('|The note about faults.'));
    expect(titled).toHaveLength(1);
  });
});

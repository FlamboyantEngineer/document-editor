import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { diffText } from './text-diff.js';
import { compareVersions } from './version-compare.js';
import { versionChangeDecorations } from './version-decorations.js';
import { countVersionChanges } from './version-scope.js';

const paragraph = (id: string, value: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: value ? [{ type: 'text', text: value }] : [],
});
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

// A node or inline decoration's attributes (ProseMirror keeps them on its type), or a widget's key.
const drawn = (decoration: object) =>
  (decoration as { type: { attrs?: object } }).type.attrs ??
  String((decoration as { spec: { key?: string } }).spec.key);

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
    const decorations = versionChangeDecorations(newer, compareVersions(older, newer), 'markup')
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

describe('blocks without ids', () => {
  const cell = (id: string, value: string): StoredNode => ({
    type: 'tableCell',
    attrs: { id: `c${id}` },
    content: [paragraph(`p${id}`, value)],
  });
  const table = (id: string, ...rows: [string, string][]): StoredNode => ({
    type: 'table',
    attrs: { id },
    content: rows.map(([a, b], index) => ({
      type: 'tableRow',
      attrs: { id: `r${id}${String(index)}` },
      content: [cell(`${id}${String(index)}a`, a), cell(`${id}${String(index)}b`, b)],
    })),
  });
  const plain = (value: string): StoredNode => ({
    type: 'paragraph',
    content: [{ type: 'text', text: value }],
  });

  it('DOCE-VERSIONS-1.8 pairs blocks without ids only inside the same container', () => {
    const before = paragraph('a0000001', 'Before');
    const after = paragraph('a0000002', 'After');
    const older = read(before, table('t0000001', ['One', 'Two']), after);
    const newer = read(before, after, table('t0000002', ['Three', 'Four']));
    // The two tables' captions, empty and without ids, are not one caption that moved.
    expect(compareVersions(older, newer).map(({ kind }) => kind)).not.toContain('move');
    // Blocks without ids in the same container still pair.
    const edited = compareVersions(
      read(plain('Words that stay the same here'), before),
      read(plain('Words that stay the same there'), before),
    );
    expect(edited.map(({ kind }) => kind)).toEqual(['modification']);
  });
});

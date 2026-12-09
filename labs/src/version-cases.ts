// The pairs of versions the version cases lab compares, one per case: the older version and the
// newer one shown with its changes. Each case is a corner of the comparison: footnotes, blocks
// deleted beside headings, lists and tables, tables that come and go, moved blocks that changed,
// changes shown over several blocks and counted once.

import type { DocumentFile, StoredNode } from '../../src/model/index.js';
import { isString } from '../../src/utils/value-guards.js';
import { text } from './lab-document.js';
import { sampleId } from './sample-ids.js';
import { VERSION_DRAWING_CASES } from './version-drawing-cases.js';

const p = (id: string, value: string | StoredNode[]): StoredNode => ({
  type: 'paragraph',
  attrs: { id: sampleId(id) },
  content: isString(value) ? [text(value)] : value,
});
const h = (id: string, value: string): StoredNode => ({
  type: 'heading',
  attrs: { id: sampleId(id), level: 1 },
  content: [text(value)],
});
const cell = (id: string, value: string, header = false): StoredNode => ({
  type: header ? 'tableHeader' : 'tableCell',
  attrs: { id: sampleId(`c${id}`) },
  content: [p(`p${id}`, value)],
});
const row = (id: string, a: string, b: string, header = false): StoredNode => ({
  type: 'tableRow',
  attrs: { id: sampleId(`r${id}`) },
  content: [cell(`${id}a`, a, header), cell(`${id}b`, b, header)],
});
const table = (id: string, ...rows: StoredNode[]): StoredNode => ({
  type: 'table',
  attrs: { id: sampleId(id) },
  content: rows,
});
// A caption keeps its own id from version to version, as an opened document gives it one.
const caption = (id: string, value: string): StoredNode => ({
  type: 'caption',
  attrs: { id: sampleId(id) },
  content: [text(value)],
});
const captioned = (title: string, ...rows: StoredNode[]): StoredNode => ({
  type: 'table',
  attrs: { id: sampleId('t3') },
  content: [caption('n3', title), ...rows],
});
const code = (title: string, value: string): StoredNode => ({
  type: 'codeBlock',
  attrs: { id: sampleId('k1') },
  content: [caption('n1', title), text(value)],
});
const item = (id: string, value: string): StoredNode => ({
  type: 'listItem',
  attrs: { id: sampleId(`i${id}`) },
  content: [p(`q${id}`, value)],
});
const list = (id: string, ...items: StoredNode[]): StoredNode => ({
  type: 'bulletList',
  attrs: { id: sampleId(id) },
  content: items,
});
const file = (...content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: null, content }],
});
const fruit = () =>
  table(
    't1',
    row('1', 'Fruit', 'Color', true),
    row('2', 'Apple', 'Red or green'),
    row('3', 'Lemon', 'Yellow'),
  );
const noted = (note: string | null): StoredNode =>
  p('a1', [
    text('A note follows this sentence'),
    ...(note === null
      ? []
      : [{ type: 'footnote', attrs: { id: 'fn000001' }, content: [text(note)] }]),
    text(' and the text goes on.'),
  ]);

/** A case: the older version, and the newer one the lab shows. */
export interface VersionCase {
  readonly older: DocumentFile;
  readonly newer: DocumentFile;
  /** How the comparison reads pending suggestions, when not as they are. */
  readonly suggestions?: 'accepted' | 'rejected';
}

const CASES = {
  footnote: {
    older: file(h('h1', 'Scope'), noted('The note about apples.'), p('a2', 'Another paragraph.')),
    newer: file(
      h('h1', 'Scope'),
      noted('The note about apples and lemons.'),
      p('a2', 'Another paragraph.'),
    ),
  },
  'footnote-gone': {
    older: file(h('h1', 'Scope'), noted('The note about apples.'), p('a2', 'Another paragraph.')),
    newer: file(h('h1', 'Scope'), noted(null), p('a2', 'Another paragraph.')),
  },
  'move-edit': {
    older: file(
      h('h1', 'Scope'),
      p('a1', 'Alpha stays as it is.'),
      p('a2', 'Beta stays as it is.'),
      p('a3', 'Gamma is moved up and reworded.'),
      p('a4', 'Delta stays as it is.'),
    ),
    newer: file(
      h('h1', 'Scope'),
      p('a3', 'Gamma was moved to the top and changed.'),
      p('a1', 'Alpha stays as it is.'),
      p('a2', 'Beta stays as it is.'),
      p('a4', 'Delta stays as it is.'),
    ),
  },
  'beside-table': {
    older: file(
      h('h1', 'Scope'),
      p('a1', 'First paragraph stays.'),
      p('a2', 'Deleted paragraph right before the table.'),
      fruit(),
      p('a3', 'Deleted paragraph right after the table.'),
      p('a4', 'Last paragraph stays.'),
    ),
    newer: file(
      h('h1', 'Scope'),
      p('a1', 'First paragraph stays.'),
      fruit(),
      p('a4', 'Last paragraph stays.'),
    ),
  },
  'table-rows': {
    older: file(
      h('h1', 'Scope'),
      p('a1', 'Before the table.'),
      fruit(),
      p('a4', 'After the table.'),
    ),
    newer: file(
      h('h1', 'Scope'),
      p('a1', 'Before the table.'),
      table(
        't1',
        row('1', 'Fruit', 'Color', true),
        row('2', 'Apple', 'Red'),
        row('4', 'Plum', 'Purple'),
      ),
      p('a4', 'After the table.'),
    ),
  },
  'table-gone': {
    older: file(
      h('h1', 'Scope'),
      p('a1', 'Before the table.'),
      fruit(),
      p('a4', 'After the table.'),
    ),
    newer: file(
      h('h1', 'Scope'),
      p('a1', 'Before the table.'),
      p('a4', 'After the table.'),
      table('t2', row('5', 'New', 'Table'), row('6', 'Second', 'Row')),
    ),
  },
  lists: {
    older: file(
      h('h1', 'Scope'),
      list(
        'l1',
        item('1', 'First item stays'),
        item('2', 'Second item is deleted'),
        item('3', 'Third item is edited'),
      ),
      p('a4', 'After the list.'),
    ),
    newer: file(
      h('h1', 'Scope'),
      list(
        'l1',
        item('1', 'First item stays'),
        item('3', 'Third item was edited'),
        item('4', 'Fourth item is new'),
      ),
      p('a4', 'After the list.'),
    ),
  },
  ends: {
    older: file(
      p('a0', 'The very first block is deleted.'),
      h('h1', 'Scope'),
      p('a1', 'Middle paragraph stays.'),
      p('a9', 'The very last block is deleted.'),
    ),
    newer: file(h('h1', 'Scope'), p('a1', 'Middle paragraph stays.')),
  },
  'all-gone': {
    older: file(h('h1', 'Scope'), p('a1', 'Everything here was deleted.'), p('a2', 'This too.')),
    newer: file({ type: 'paragraph', attrs: { id: sampleId('z1') } }),
  },
  // Words deleted at a paragraph's end and at another's start, where the caret goes beside them.
  'words-at-ends': {
    older: file(
      h('h1', 'Scope'),
      p('a1', 'This paragraph lost the words at its end.'),
      p('a2', 'Gone first, the rest of this paragraph stays.'),
      p('a3', 'The last paragraph stays.'),
    ),
    newer: file(
      h('h1', 'Scope'),
      p('a1', 'This paragraph lost the words'),
      p('a2', 'the rest of this paragraph stays.'),
      p('a3', 'The last paragraph stays.'),
    ),
  },
  // A caption edited past likeness, a row moved whole and a code block deleted with its caption:
  // each one change, counted once.
  'counted-once': {
    older: file(
      h('h1', 'Scope'),
      captioned(
        'Fruit',
        row('1', 'Fruit', 'Color', true),
        row('2', 'Apple', 'Red'),
        row('3', 'Lemon', 'Yellow'),
      ),
      code('Start the pump', 'pump.start();'),
      p('a1', 'The paragraph after them stays.'),
    ),
    newer: file(
      h('h1', 'Scope'),
      captioned(
        'Fruit we grow, by color',
        row('1', 'Fruit', 'Color', true),
        row('3', 'Lemon', 'Yellow'),
        row('2', 'Apple', 'Red'),
      ),
      p('a1', 'The paragraph after them stays.'),
    ),
  },
  // Deleted paragraphs taller than a page together, so the pages make room for them.
  'page-gone': {
    older: file(
      h('h1', 'Scope'),
      ...Array.from({ length: 40 }, (_, index) =>
        p(`g${String(index)}`, `Deleted paragraph ${String(index + 1)} took a line of its own.`),
      ),
      p('a1', 'The paragraph kept after them.'),
    ),
    newer: file(h('h1', 'Scope'), p('a1', 'The paragraph kept after them.')),
  },
  ...VERSION_DRAWING_CASES,
} satisfies Readonly<Record<string, VersionCase>>;

/** The cases by name, in the order the lab lists them. */
export const VERSION_CASES: ReadonlyMap<string, VersionCase> = new Map(Object.entries(CASES));

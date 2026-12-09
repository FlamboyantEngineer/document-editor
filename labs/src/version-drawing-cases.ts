// The version cases lab's pairs that check how changes are drawn: blocks and objects of every kind
// that can change, deleted, new or edited, in the place they changed.

import type { DocumentFile, StoredNode } from '../../src/model/index.js';
import { isString } from '../../src/utils/value-guards.js';
import { text } from './lab-document.js';
import type { VersionCase } from './version-cases.js';

const p = (id: string, value: string | StoredNode[]): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: isString(value) ? [text(value)] : value,
});
const scope: StoredNode = {
  type: 'heading',
  attrs: { id: 'b0000001', level: 1 },
  content: [text('Scope')],
};
const last = p('b00000ff', 'The last paragraph stays as it is.');
const file = (...content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: null, content: [scope, ...content, last] }],
});
const code = (id: string, value: string): StoredNode => ({
  type: 'codeBlock',
  attrs: { id },
  content: [text(value)],
});
const equation = (id: string, source: string): StoredNode => ({
  type: 'mathBlock',
  attrs: { id, source },
});
const math = (source: string): StoredNode => ({ type: 'math', attrs: { source } });
// A picture of one color, as a data address.
const picture = (fill: string, width: number, height: number) =>
  `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${String(width)}' height='${String(height)}'%3E%3Crect width='${String(width)}' height='${String(height)}' fill='%23${fill}'/%3E%3C/svg%3E`;
const image = (fill: string, alt: string): StoredNode => ({
  type: 'image',
  attrs: { src: picture(fill, 16, 16), alt, width: 16, height: 16 },
});
const mention = (person: string, label: string): StoredNode => ({
  type: 'mention',
  attrs: { person, label },
});
const figure = (id: string, fill: string, caption: string | null): StoredNode => ({
  type: 'figure',
  attrs: { id, src: picture(fill, 300, 90), alt: 'Drawing', width: 300, height: 90 },
  // A caption keeps its own id from version to version, as an opened document gives it one.
  content:
    caption === null
      ? []
      : [{ type: 'caption', attrs: { id: `c${id.slice(1)}` }, content: [text(caption)] }],
});
const footnote = (id: string, value: string): StoredNode => ({
  type: 'footnote',
  attrs: { id },
  content: [text(value)],
});

const cell = (id: string, value: string, colspan = 1): StoredNode => ({
  type: 'tableCell',
  attrs: { id: `c${id.slice(1)}`, colspan },
  content: [p(id, value)],
});
const table = (...rows: StoredNode[][]): StoredNode => ({
  type: 'table',
  attrs: { id: 'b0000061' },
  content: rows.map((cells, index) => ({
    type: 'tableRow',
    attrs: { id: `b000006${String(index + 2)}` },
    content: cells,
  })),
});

// Text another writer suggests deleting or inserting.
const suggested = (value: string, kind: 'deletion' | 'insertion'): StoredNode => ({
  type: 'text',
  text: value,
  marks: [{ type: kind, attrs: { id: 'c0000051', author: 'grace' } }],
});

/** The cases by name, in the order the lab lists them. */
export const VERSION_DRAWING_CASES = {
  // A code block deleted between a code block and an equation that both changed.
  code: {
    older: file(
      code('b0000002', 'const limit = 25;\nreport(limit);'),
      code('b0000003', 'deleted();'),
      equation('b0000004', 'a^2 + b^2 = c^2'),
      p('b0000005', 'After the code.'),
    ),
    newer: file(
      code('b0000002', 'const limit = 30;\nreport(limit);'),
      equation('b0000004', 'a^2 + b^2 = d^2'),
      p('b0000005', 'After the code was edited.'),
    ),
  },
  // Objects in a line: an equation whose text changed, a picture and a mention changed, an equation
  // deleted and a picture added.
  objects: {
    older: file(
      p('b0000011', [text('Only the equation '), math('x^2'), text(' changes here.')]),
      p('b0000012', [text('Only the picture '), image('c00', 'Red'), text(' changes here.')]),
      p('b0000013', [text('Only the person '), mention('grace', 'Grace'), text(' changes here.')]),
      p('b0000014', [text('An equation '), math('y_1'), text(' is deleted and a picture added.')]),
    ),
    newer: file(
      p('b0000011', [text('Only the equation '), math('x^3'), text(' changes here.')]),
      p('b0000012', [text('Only the picture '), image('0a0', 'Green'), text(' changes here.')]),
      p('b0000013', [text('Only the person '), mention('ada', 'Ada'), text(' changes here.')]),
      p('b0000014', [
        text('An equation is deleted and a picture '),
        image('00c', 'Blue'),
        text(' added.'),
      ]),
    ),
  },
  // Figures: a caption edited, a figure deleted, a picture changed and a figure added.
  figures: {
    older: file(
      figure('b0000021', 'cde', 'The valve in its seat'),
      p('b0000022', 'Between the figures.'),
      figure('b0000023', 'edc', 'A figure that is deleted'),
      figure('b0000024', '8a8', 'A figure whose picture changes'),
    ),
    newer: file(
      figure('b0000021', 'cde', 'The valve seated'),
      p('b0000022', 'Between the figures.'),
      figure('b0000024', 'a88', 'A figure whose picture changes'),
      figure('b0000025', 'aa8', 'A new figure'),
    ),
  },
  // A rule deleted, a page break added, and an equation deleted after a deleted figure.
  breaks: {
    older: file(
      p('b0000031', 'Before the rule.'),
      { type: 'rule', attrs: { id: 'b0000032' } },
      p('b0000033', 'After the rule that is deleted.'),
      figure('b0000034', 'cde', null),
      equation('b0000035', 'e = mc^2'),
    ),
    newer: file(
      p('b0000031', 'Before the rule.'),
      p('b0000033', 'After the rule that is deleted.'),
      { type: 'pageBreak', attrs: { id: 'b0000036' } },
    ),
  },
  // Footnote markers: one deleted, two added.
  markers: {
    older: file(
      p('b0000041', [
        text('First'),
        footnote('b0000042', 'Note one stays.'),
        text(' and second'),
        footnote('b0000043', 'Note two is deleted.'),
        text(' here.'),
      ]),
      p('b0000044', 'Another paragraph without notes.'),
    ),
    newer: file(
      p('b0000041', [
        text('First'),
        footnote('b0000042', 'Note one stays.'),
        text(' and second here.'),
      ]),
      p('b0000044', [
        text('Another paragraph'),
        footnote('b0000045', 'Note three is new.'),
        text(' without notes.'),
      ]),
    ),
  },
  // A cell merged away: the cell before it spans its column.
  merged: {
    older: file(
      table(
        [cell('b0000071', 'Condition'), cell('b0000072', 'Limit')],
        [cell('b0000073', 'Overheat'), cell('b0000074', 'Twenty five')],
      ),
    ),
    newer: file(
      table(
        [cell('b0000071', 'Condition'), cell('b0000072', 'Limit')],
        [cell('b0000073', 'Overheat and more', 2)],
      ),
    ),
  },
  // Compared with suggestions accepted: a pending replacement of more than the comparison deletes.
  suggested: {
    suggestions: 'accepted',
    older: file(p('b0000051', 'The valve closes within one second of the alarm.')),
    newer: file(
      p('b0000051', [
        text('The valve closes within '),
        suggested('one second', 'deletion'),
        suggested('two seconds', 'insertion'),
        text(' of the alarm.'),
      ]),
    ),
  },
} satisfies Readonly<Record<string, VersionCase>>;

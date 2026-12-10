import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import type { Fields, JsonValue } from '../../utils/value-guards.js';
import {
  type DocumentFile,
  isDocumentFormatError,
  readDocumentFile,
  type StoredNode,
  writeDocumentFile,
} from '../index.js';
import { MAX_NAME_LENGTH } from './stored-attr-rules.js';

const fileOf = (content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  template: null,
  sections: [{ name: 'body', content }],
});

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const cell = (attrs: Fields): StoredNode => ({
  type: 'tableRow',
  content: [{ type: 'tableCell', attrs, content: [{ type: 'paragraph', content: [text('A')] }] }],
});
const table = (attrs: Fields): StoredNode => ({
  type: 'table',
  content: [{ type: 'caption' }, cell(attrs)],
});
const figure = (attrs: Fields): StoredNode => ({
  type: 'figure',
  attrs: { src: 'data:image/gif;base64,R0lGOD', width: 40, height: 30, ...attrs },
  content: [{ type: 'caption' }],
});

// A name, the stored attribute, a stored node holding a value of it, and values out of range.
type Case = [string, string, (value: JsonValue) => StoredNode, JsonValue[]];

// What a cell's colour may not be: style text beyond a colour, another resource, a function of
// anything but numbers (the colours of R12-FMT-1).
const NOT_COLOURS: JsonValue[] = [
  'red;background:url(//example.test/x)',
  'url(//example.test/x)',
  'red;position:fixed;inset:0;background:url(//example.test/x)',
  'red !important;} body{display:none',
  'expression(alert(1))',
  'red/**/;/**/background-image:url(//example.test/x)',
  String.raw`red\3b background:url(//example.test/x)`,
  'image-set(url(//example.test/x) 1x)',
  'var(--x, url(//example.test/x))',
];

const CASES: Case[] = [
  [
    'heading level',
    'level',
    (level) => ({ type: 'heading', attrs: { level }, content: [text('A')] }),
    [0, 7, 1.5, 1e9, '2', true],
  ],
  [
    'paragraph level',
    'level',
    (level) => ({ type: 'paragraph', attrs: { level }, content: [text('A')] }),
    [0, 7, 1e308, '2'],
  ],
  [
    'paragraph style',
    'style',
    (style) => ({ type: 'paragraph', attrs: { style }, content: [text('A')] }),
    [7, { name: 'aside' }, 'a'.repeat(MAX_NAME_LENGTH + 1)],
  ],
  [
    'element id',
    'id',
    (id) => ({ type: 'paragraph', attrs: { id }, content: [text('A')] }),
    [7, [], 'a'.repeat(200_000)],
  ],
  [
    'writer',
    'author',
    (author) => ({ type: 'paragraph', attrs: { author }, content: [text('A')] }),
    [7, { id: 'person' }],
  ],
  [
    'list of contents depth',
    'depth',
    (depth) => ({ type: 'contents', attrs: { depth } }),
    [0, 7, 0.5],
  ],
  [
    'list start',
    'start',
    (start) => ({
      type: 'orderedList',
      attrs: { start },
      content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [text('A')] }] }],
    }),
    [-1, 0.5, 1e9, 1e308],
  ],
  [
    'linked code first line',
    'startLine',
    (startLine) => ({ type: 'linkedCode', attrs: { url: 'https://example.com', startLine } }),
    [0, -3, 0.5, 1e9, '120'],
  ],
  ['row height', 'rowHeight', (rowHeight) => table({ rowHeight }), [0, 0.5, 1e9, '48', -48]],
  ['cell text colour', 'color', (color) => table({ color }), NOT_COLOURS],
  ['cell background', 'background', (background) => table({ background }), NOT_COLOURS],
  ['figure width', 'width', (width) => figure({ width }), [0.5, 1e9, 1e308]],
  ['caption flag', 'captionEnabled', (captionEnabled) => figure({ captionEnabled }), ['yes', 1]],
];

describe('stored attribute values (DOCE-FORMAT-1.8)', () => {
  const rows = CASES.flatMap(([name, stored, node, values]) =>
    values.map((value): [string, JsonValue, string, Case[2]] => [name, value, stored, node]),
  );
  it.each(rows)(
    'DOCE-FORMAT-1.8 refuses a %s of %j under the default policy and leaves it out when lenient',
    (_name, value, stored, node) => {
      const file = fileOf([node(value)]);
      let error: Error | undefined;
      try {
        readDocumentFile(file, documentSchema);
      } catch (error_) {
        if (error_ instanceof Error) error = error_;
      }
      expect(isDocumentFormatError(error)).toBe(true);
      expect(String(error)).toContain('cannot be read: it must be');
      const { doc, problems } = readDocumentFile(file, documentSchema, { unknown: 'drop' });
      expect(problems).toContainEqual(
        expect.objectContaining({ message: expect.stringContaining(`${stored} cannot be read`) }),
      );
      // The attribute takes its default, or a node that requires it is left out: never written back.
      const written = JSON.stringify(writeDocumentFile(doc));
      expect(written).not.toContain(`"${stored}":${JSON.stringify(value)}`);
    },
  );

  it('DOCE-FORMAT-1.8 reads values in range as they are', () => {
    const file = fileOf([
      { type: 'heading', attrs: { level: 6, style: 'lead' }, content: [text('A')] },
      { type: 'paragraph', attrs: { level: 6 }, content: [text('B')] },
      { type: 'contents', attrs: { depth: 1 } },
      {
        type: 'orderedList',
        attrs: { start: 0 },
        content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [text('C')] }] }],
      },
      { type: 'linkedCode', attrs: { url: 'https://example.com', startLine: 120 } },
      table({ rowHeight: 48.5, color: '#333', background: 'rgb(238 238 238 / 50%)' }),
      table({ color: 'teal', background: 'hsl(120, 50%, 40%)' }),
      figure({ width: 1200.5, captionEnabled: false }),
    ]);
    const { doc, problems } = readDocumentFile(file, documentSchema);
    expect(problems).toEqual([]);
    expect(writeDocumentFile(doc).sections[0]?.content).toEqual(file.sections[0]?.content);
  });
});

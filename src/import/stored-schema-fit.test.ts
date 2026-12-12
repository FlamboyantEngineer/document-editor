// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { DocumentFile, StoredNode } from '../model/format/document-format.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import { storedCaption } from '../model/schema/caption-content.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import { createImportWarnings } from './import-warnings.js';
import { fitStoredSection } from './stored-schema-fit.js';

const text = (value: string, ...marks: string[]): StoredNode => {
  const node: StoredNode = { type: 'text', text: value };
  if (marks.length) node.marks = marks.map((type) => ({ type }));
  return node;
};
const para = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });
const cell = (...content: StoredNode[]): StoredNode => ({ type: 'tableCell', content });
const row = (...content: StoredNode[]): StoredNode => ({ type: 'tableRow', content });

function fit(blocks: StoredNode[]) {
  const warnings = createImportWarnings();
  const fitted = fitStoredSection({ content: blocks }, warnings, 624).content;
  const file: DocumentFile = { formatVersion: 1, sections: [{ content: fitted }] };
  expect(readDocumentFile(file, createDocumentSchema()).problems).toEqual([]);
  return {
    fitted,
    warnings: warnings.list().map(({ code, detail, count }) => ({ code, detail, count })),
  };
}

describe('fitting what a reader gives to the schema', () => {
  it('DOCE-IMPORT-2.9 checks placement through a quote inside a list item', () => {
    const first = para(text('First'));
    const last = para(text('Last'));
    const quote = { type: 'blockquote', content: [first, { type: 'pageBreak' }, last] };
    const { fitted, warnings } = fit([
      { type: 'bulletList', content: [{ type: 'listItem', content: [quote] }] },
      quote,
    ]);
    expect(fitted[0]?.content?.[0]?.content).toEqual([
      { type: 'paragraph' },
      { type: 'blockquote', content: [first, last] },
    ]);
    expect(fitted[1]).toEqual(quote);
    expect(warnings).toEqual([
      { code: 'content-left-out', detail: 'misplaced pageBreak', count: 1 },
    ]);
  });

  it('DOCE-IMPORT-2.9 preserves the outer footnote when a second marker is inside it', () => {
    const note = { type: 'footnote', content: [text('Note'), { type: 'footnote' }] };
    const { fitted, warnings } = fit([para(text('Body'), note)]);
    expect(fitted).toEqual([para(text('Body'), { type: 'footnote', content: [text('Note')] })]);
    expect(warnings).toEqual([
      { code: 'content-left-out', detail: 'misplaced footnote', count: 1 },
    ]);
  });

  it('DOCE-IMPORT-2.9 keeps content the schema allows as it is', () => {
    const blocks: StoredNode[] = [
      para(text('One ', 'bold'), { type: 'footnote', content: [text('Note')] }),
      { type: 'table', content: [storedCaption('Rows'), row(cell(para(text('a'))))] },
      { type: 'codeBlock', content: [storedCaption(''), text('let x = 1;')] },
      {
        type: 'figure',
        attrs: { src: 'a.png', width: 10, height: 10 },
        content: [storedCaption('')],
      },
      { type: 'bulletList', content: [{ type: 'listItem', content: [para(text('Item'))] }] },
      { type: 'mathBlock', attrs: { source: 'x^2' } },
      { type: 'rule' },
    ];
    expect(fit(blocks)).toEqual({ fitted: blocks, warnings: [] });
  });

  it('DOCE-IMPORT-2.9 leaves out a table with no rows and a container with nothing in it', () => {
    const { fitted, warnings } = fit([
      { type: 'table', content: [storedCaption('')] },
      { type: 'blockquote' },
      { type: 'bulletList', content: [] },
      para(text('Kept')),
    ]);
    expect(fitted).toEqual([para(text('Kept'))]);
    expect(warnings).toEqual([
      { code: 'content-left-out', detail: 'empty table', count: 1 },
      { code: 'content-left-out', detail: 'empty blockquote', count: 1 },
      { code: 'content-left-out', detail: 'empty bulletList', count: 1 },
    ]);
  });

  it('DOCE-IMPORT-2.9 keeps an empty cell as an empty paragraph, so its table keeps its shape', () => {
    const { fitted } = fit([
      { type: 'table', content: [storedCaption(''), row(cell(), cell(para(text('b'))))] },
    ]);
    expect(fitted[0]?.content?.[1]).toEqual(
      row(cell({ type: 'paragraph' }), cell(para(text('b')))),
    );
  });

  it('DOCE-IMPORT-2.9 gives a list item the paragraph its kind starts with', () => {
    const table = { type: 'table', content: [storedCaption(''), row(cell(para(text('t'))))] };
    const { fitted, warnings } = fit([
      { type: 'orderedList', content: [{ type: 'listItem', content: [table] }] },
    ]);
    expect(fitted).toEqual([
      {
        type: 'orderedList',
        content: [{ type: 'listItem', content: [{ type: 'paragraph' }, table] }],
      },
    ]);
    expect(warnings).toEqual([]);
  });

  it('DOCE-IMPORT-2.9 leaves out misplaced nodes and the marks a parent does not allow', () => {
    const { fitted, warnings } = fit([
      text('loose text'),
      para(text('in'), { type: 'pageBreak' }, text('line')),
      { type: 'codeBlock', content: [text('code', 'bold')] },
      { type: 'unknownThing' },
    ]);
    expect(fitted).toEqual([
      para(text('in'), text('line')),
      { type: 'codeBlock', content: [text('code')] },
    ]);
    expect(warnings).toEqual([
      { code: 'content-left-out', detail: 'misplaced text', count: 1 },
      { code: 'content-left-out', detail: 'misplaced pageBreak', count: 1 },
      { code: 'content-left-out', detail: 'misplaced unknownThing', count: 1 },
    ]);
  });
});

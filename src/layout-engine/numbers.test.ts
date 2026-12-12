import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import {
  BASE_TEMPLATE,
  readDocumentFile,
  type StoredNode,
  type TemplateFile,
} from '../model/index.js';
import { labelParts, lineMarks } from './line-marks.js';
import { documentNumbers, placeNumber } from './numbers.js';
import { createTextLayout } from './text-layout.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (value: string, level = 1): StoredNode => ({
  type: 'paragraph',
  attrs: { level },
  content: [text(value)],
});
const heading = (value: string, level = 1): StoredNode => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
});

const TEMPLATE: TemplateFile = {
  ...BASE_TEMPLATE,
  styles: {
    ...BASE_TEMPLATE.styles,
    paragraph: { ...BASE_TEMPLATE.styles?.paragraph, numbering: { format: '1.1.' } },
  },
};

function documentOf(content: StoredNode[]) {
  return readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema)
    .doc;
}

beforeEach(() => installFakeCanvas());

const measure = (value: string) => value.length * 6;

describe('documentNumbers', () => {
  it('DOCE-PAGINATION-9.9 numbers headings and paragraphs as the stylesheet shows them', () => {
    const doc = documentOf([
      heading('Scope'),
      paragraph('One'),
      heading('Terms', 2),
      paragraph('Two'),
      paragraph('Three', 2),
    ]);
    const numbers = documentNumbers(doc, TEMPLATE);
    expect([...numbers.headings.values()]).toEqual(['1. ', '1.1. ']);
    expect([...numbers.paragraphs.values()].map((entry) => [entry.label, entry.level])).toEqual([
      ['1.1.', 1],
      ['1.1.1.', 1],
      ['1.1.1.1.', 2],
    ]);
    const [first] = numbers.headings.keys();
    expect(first === undefined ? null : doc.nodeAt(first)?.textContent).toBe('Scope');
  });

  it('DOCE-PAGINATION-9.9 places a number in its gutter and the text after it', () => {
    const reserved = placeNumber({
      number: { label: '1.', level: 1, levelStyle: { styleConfig: null } },
      size: 12,
      indentation: 0,
      measure,
    });
    // `1.` reserves 3ch: the digit, the stop and a gap, each the width of the font's zero.
    expect(reserved).toEqual({ firstStart: 0, restStart: 18, box: 18 });
    const positioned = placeNumber({
      number: {
        label: '1.1.',
        level: 2,
        levelStyle: { styleConfig: null, numberIndent: '10px', textIndent: '45px' },
      },
      size: 12,
      indentation: 0,
      measure,
    });
    expect(positioned).toEqual({ firstStart: 10, restStart: 45, box: 35 });
  });

  it('DOCE-PAGINATION-9.9 DOCE-PAGINATION-11.2 draws the break after a number that fills its line', () => {
    const engine = createTextLayout({ template: BASE_TEMPLATE });
    const title = documentSchema.node('heading', null, documentSchema.text('Introduction'));
    const numbered = engine.layoutText(title, { width: 150, prefix: '1. ' });
    if (!numbered.ok) throw new Error(numbered.reason);
    expect(numbered.table.lines.map(({ from, to }) => [from, to])).toEqual([
      [0, 0],
      [0, 12],
    ]);
    expect(labelParts(numbered.table)).toEqual([{ text: '1. ', breaks: true }]);
    expect(lineMarks(title, { ...numbered.table, justify: false }, { prefixed: true })).toEqual([]);

    const node = documentSchema.node('paragraph', null, documentSchema.text('Consideration'));
    const number = { label: '1.', level: 1, levelStyle: { styleConfig: null, textIndent: '0px' } };
    const result = engine.layoutText(node, { width: 90, number });
    if (!result.ok) throw new Error(result.reason);
    expect(result.table.lines.map(({ from, to }) => [from, to])).toEqual([
      [0, 0],
      [0, 13],
    ]);
    expect(lineMarks(node, { ...result.table, justify: false }, { prefixed: true })).toEqual([
      { from: 0, to: 0, side: -1, class: 'de-forced-lines__end' },
    ]);
  });

  it('DOCE-PAGINATION-9.9 keeps a fitting heading number generated and splits a long one on its planned lines', () => {
    const title = documentSchema.node('heading', null, documentSchema.text('A'));
    const engine = createTextLayout({ template: BASE_TEMPLATE });
    const prefix = 'Chapter 1. ';
    const wide = engine.layoutText(title, { width: 200, prefix });
    const narrow = engine.layoutText(title, { width: 90, prefix });
    if (!wide.ok || !narrow.ok) throw new Error('heading not laid out');
    expect(labelParts(wide.table)).toBeNull();
    expect(labelParts(narrow.table)).toEqual([
      { text: 'Chapter ', breaks: true },
      { text: '1. ', breaks: false },
    ]);
  });

  it('DOCE-PAGINATION-11.2 breaks only once before a comparison word following the heading number', () => {
    const engine = createTextLayout({ template: BASE_TEMPLATE });
    const title = documentSchema.node('heading', null, documentSchema.text('A'));
    const laid = engine.layoutText(title, {
      width: 110,
      prefix: '1. ',
      inserted: [{ offset: 0, pieces: ['Original '], sides: [-2] }],
    });
    if (!laid.ok) throw new Error(laid.reason);
    expect(labelParts(laid.table)).toBeNull();
    expect(lineMarks(title, { ...laid.table, justify: false }, { prefixed: true })).toEqual([
      { from: 0, to: 0, side: -3, class: 'de-forced-lines__break' },
    ]);
  });

  it('DOCE-PAGINATION-9.9 lays a numbered paragraph out after its number', () => {
    const doc = documentOf([paragraph('aaaa bbbb cccc dddd')]);
    const numbers = documentNumbers(doc, TEMPLATE);
    const [[pos, number] = []] = [...numbers.paragraphs];
    const node = pos === undefined ? null : doc.nodeAt(pos);
    if (!node || !number) throw new Error('no numbered paragraph');
    const engine = createTextLayout({ template: TEMPLATE });
    const result = engine.layoutText(node, { width: 100, number });
    if (!result.ok) throw new Error(result.reason);
    // `1.` at level 1 with no positions: the number at the edge in an 18px box (3ch), the
    // other lines at 18px; the first line holds the box and three words.
    expect(result.table.lines.map((line) => [line.from, line.left])).toEqual([
      [0, 0],
      [15, 18],
    ]);
  });
});

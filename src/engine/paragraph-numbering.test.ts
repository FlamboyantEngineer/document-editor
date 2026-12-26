import type { Attrs, Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { DecorationSet, EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { expectInstance } from '../../test/narrowing.js';
import { node, page, pagesDocument } from '../../test/pages-fixtures.js';
import { createTextLayout, lineTableMeasurement } from '../layout-engine/text-layout.js';
import type { NumberingSettings } from '../model/format/template-format.js';
import {
  BASE_TEMPLATE,
  parseNumberingStyle,
  readDocumentFile,
  type StoredNode,
  type TemplateFile,
} from '../model/index.js';
import { splitParagraph } from '../model/pagination/text-split.js';
import {
  createParagraphNumbering,
  formatParagraphNumber,
  listNumberedParagraphs,
} from './index.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (value: string, level = 1): StoredNode => ({
  type: 'paragraph',
  attrs: { level },
  content: value ? [text(value)] : [],
});
const heading = (value: string, level = 1, title = false): StoredNode => ({
  type: 'heading',
  attrs: { level, title },
  content: [text(value)],
});

const numbering = (format: string, extra: Omit<NumberingSettings, 'format'> = {}) => ({
  paragraph: { numbering: { format, ...extra } },
});

const TEMPLATE: TemplateFile = {
  formatVersion: 1,
  id: 'numbered',
  styles: numbering('1.1.'),
  sections: [
    { name: 'body' },
    { name: 'appendix', restartNumbering: true },
    { name: 'plain', restartNumbering: false, styles: numbering('') },
  ],
};

function documentOf(...sections: { name: string | null; content: StoredNode[] }[]) {
  return readDocumentFile({ formatVersion: 1, sections }, documentSchema).doc;
}

const numbersOf = (doc: ReturnType<typeof documentOf>, template = TEMPLATE) =>
  listNumberedParagraphs(doc, template).map((entry) => entry.text);

const rtl = (value: string) => documentSchema.text(value);

const br = () => node('hard_break', null);

const at = (current: EditorState, value: string) => {
  let found = -1;
  current.doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === 'paragraph' && node.textContent === value) found = pos;
  });
  return found + 1;
};

const blank = (splitPartIndex: number, children: Node[]) =>
  node('paragraph', { dataId: 'blank', splitPartIndex }, children);

const attributedNode = (name: string, attrs: Attrs | null, content?: Node[]) => {
  const type = documentSchema.nodes[name];
  if (!type) throw new Error(name);
  return type.create(attrs, content);
};

describe('paragraph numbering', () => {
  it('DOCE-NUMBERING-6.1 numbers a split paragraph on its blank first part when another part has text', () => {
    installFakeCanvas();
    const whole = node('paragraph', { dataId: 'split' }, [
      br(),
      br(),
      br(),
      rtl('אבג'),
      br(),
      rtl('ד'),
      br(),
      rtl('ה'),
    ]);
    const after = node('paragraph', null, [documentSchema.text('After')]);
    const canonical = pagesDocument([page([whole, after])], 'body');
    const [first] = listNumberedParagraphs(canonical, TEMPLATE);
    if (!first) throw new Error('The whole paragraph earns a number');
    const layout = createTextLayout({ template: TEMPLATE });
    const measured = layout.layoutText(whole, {
      width: 90,
      number: { label: first.text, level: first.level, levelStyle: first.levelStyle },
    });
    if (!measured.ok || !measured.table.lines[0]) throw new Error('The paragraph has lines');
    const split = splitParagraph(
      {
        node: whole,
        height: measured.table.height,
        marginTop: 0,
        marginBottom: 0,
        measurement: lineTableMeasurement(measured.table),
      },
      measured.table.lines[0].height * 2,
    );
    const tail = split?.tail[0]?.node;
    if (!split || !tail) throw new Error('The paragraph splits at a hard break');
    expect([split.head.node.textContent, tail.textContent]).toEqual(['', 'אבגדה']);
    const pages = pagesDocument(
      [
        page([split.head.node]),
        page([tail, blank(0, [br()])]),
        page([blank(1, [documentSchema.text(' \u200B')]), after]),
      ],
      'body',
    );
    const numbered = listNumberedParagraphs(pages, TEMPLATE);
    expect(
      numbered.map(({ pos, continued, text }) => [pages.nodeAt(pos), text, continued]),
    ).toEqual([
      [split.head.node, '1.', undefined],
      [tail, '1.', true],
      [after, '2.', undefined],
    ]);
    expect(numbered[1]?.style).toBe(numbered[0]?.style);
  });

  it("DOCE-NUMBERING-6.1 gives a paragraph's later part on the pages its first part's text position and no number, counting nothing again", () => {
    const part = (value: string, attrs: Attrs) =>
      attributedNode('paragraph', attrs, [documentSchema.text(value)]);
    const page = (blocks: Node[]) =>
      attributedNode('page', null, [
        attributedNode('page_header', null),
        attributedNode('page_content', null, blocks),
        attributedNode('page_footnotes', null, []),
        attributedNode('page_footer', null),
      ]);
    const pages = attributedNode('doc', null, [
      attributedNode('page_section', { sectionName: 'body' }, [
        page([part('one', { dataId: 'p1', splitPartIndex: 0 })]),
        page([part('more', { dataId: 'p1', splitPartIndex: 1 }), part('two', { dataId: 'p2' })]),
      ]),
    ]);
    const shown = listNumberedParagraphs(pages, TEMPLATE).map(({ text, style, continued }) => ({
      text,
      style,
      continued,
    }));
    expect(shown.map(({ text, continued }) => [text, continued])).toEqual([
      ['1.', undefined],
      ['1.', true],
      ['2.', undefined],
    ]);
    expect(shown[1]?.style).toBe(shown[0]?.style);
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        doc: pages,
        plugins: [createParagraphNumbering({ template: () => TEMPLATE })],
      }),
    });
    const [, later, after] = [...view.dom.querySelectorAll('p')];
    expect(later).toHaveAttribute('data-paragraph-number', '');
    expect(later).toHaveAttribute('data-paragraph-continued', 'true');
    expect(after).toHaveAttribute('data-paragraph-number', '2.');
    expect(after).not.toHaveAttribute('data-paragraph-continued');
    view.destroy();
  });

  it('DOCE-NUMBERING-6.1 numbers top-level paragraphs with text where the template numbers them', () => {
    const doc = documentOf(
      {
        name: 'body',
        content: [
          paragraph('One'),
          paragraph(' ​'),
          { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('Item')] }] },
          paragraph('Two'),
        ],
      },
      { name: 'plain', content: [paragraph('Unnumbered')] },
    );
    expect(numbersOf(doc)).toEqual(['1.', '2.']);
    expect(numbersOf(doc, { formatVersion: 1, id: 'none' })).toEqual([]);
    // The base template keeps its paragraph format switched off.
    expect(numbersOf(doc, BASE_TEMPLATE)).toEqual([]);
  });

  it('DOCE-NUMBERING-6.1 shows the number and level on the paragraph in the view', () => {
    const doc = documentOf({ name: 'body', content: [paragraph('One'), paragraph('Deeper', 2)] });
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        doc,
        plugins: [createParagraphNumbering({ template: () => TEMPLATE })],
      }),
    });
    const [first, second] = [...view.dom.querySelectorAll('p')];
    expect(first).toHaveAttribute('data-paragraph-number', '1.');
    expect(first).toHaveAttribute('data-paragraph-level', '1');
    expect(second).toHaveAttribute('data-paragraph-number', '1.1.');
    expect(second?.getAttribute('style')).toContain('--doc-paragraph-indentation: 20pt');
    view.destroy();
  });

  it('DOCE-NUMBERING-6.2 counts across sections, restarting at headings and sections', () => {
    const doc = documentOf(
      {
        name: 'body',
        content: [
          heading('Title', 1, true),
          paragraph('Before'),
          paragraph('Sub', 2),
          heading('Scope'),
          paragraph('A'),
          paragraph('B'),
        ],
      },
      { name: 'body', content: [paragraph('C')] },
      { name: 'appendix', content: [paragraph('D')] },
    );
    expect(numbersOf(doc)).toEqual(['1.', '1.1.', '1.', '2.', '3.', '1.']);
  });

  it('DOCE-NUMBERING-6.5 numbers paragraphs under a numbered heading after its number', () => {
    const headed: TemplateFile = {
      formatVersion: 1,
      id: 'headed',
      styles: {
        heading1: { numbering: { format: '1.' } },
        heading2: { numbering: { format: '1.1.' } },
        heading3: { numbering: { format: 'A-1-1' } },
        paragraph: { numbering: { format: '1.1.1.1.' } },
      },
      sections: [{ name: 'body' }],
    };
    const doc = documentOf({
      name: 'body',
      content: [
        paragraph('Before'),
        heading('One'),
        heading('One two', 2),
        heading('One three', 2),
        paragraph('A'),
        paragraph('A sub', 2),
        paragraph('B'),
        heading('Unseparated', 3),
        paragraph('C'),
        { ...heading('Unnumbered', 2), attrs: { level: 2, numbered: false } },
        paragraph('D'),
      ],
    });
    expect(numbersOf(doc, headed)).toEqual([
      '1.',
      '1.2.1.',
      '1.2.1.1.',
      '1.2.2.',
      'A-2-1.1.',
      '1.',
    ]);
  });

  it('DOCE-NUMBERING-6.6 DOCE-LABS-2.3 keeps the numbers while typing leaves each block earning one', () => {
    const doc = documentOf({ name: 'body', content: [paragraph('One'), paragraph('')] });
    const state = EditorState.create({
      doc,
      plugins: [createParagraphNumbering({ template: () => TEMPLATE })],
    });
    const plugin = state.plugins[0];
    const numbers = (current: EditorState) =>
      expectInstance<unknown, DecorationSet>(plugin?.getState(current), DecorationSet)
        .find()
        .map((each) => each.from);
    const typed = state.apply(state.tr.insertText('ne', at(state, 'One')));
    expect(plugin?.getState(typed)).not.toBe(plugin?.getState(state));
    expect(numbers(typed)).toEqual(numbers(state));
    // Typing into the empty paragraph earns it a number, so the paragraphs are numbered again.
    const filled = typed.apply(typed.tr.insertText('Two', at(typed, '')));
    expect(listNumberedParagraphs(filled.doc, TEMPLATE).map((entry) => entry.text)).toEqual([
      '1.',
      '2.',
    ]);
    expect(numbers(filled)).toHaveLength(2);
  });

  it('DOCE-NUMBERING-6.3 writes the number with its levels, separators and affixes', () => {
    expect(formatParagraphNumber(parseNumberingStyle('1.a'), [2, 3])).toBe('2.c');
    expect(formatParagraphNumber(parseNumberingStyle('I.'), [4, 2])).toBe('IV.II.');
    expect(
      formatParagraphNumber(parseNumberingStyle('1.'), [3], { prefix: '§', suffix: ')' }),
    ).toBe('§.3.)');
    expect(formatParagraphNumber(parseNumberingStyle('1'), [3], { prefix: 'No ' })).toBe('No 3');
  });
});

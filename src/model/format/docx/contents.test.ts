// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readZipParts } from '../../../../test/docx-parts.js';
import type { Fields } from '../../../utils/value-guards.js';
import type { DocumentFile, StoredNode } from '../document-format.js';
import { type DocxOptions, writeDocx } from '../docx.js';
import type { LeftOutNode } from '../left-out.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const heading = (id: string, level: number, value: string): StoredNode => ({
  type: 'heading',
  attrs: { id, level },
  content: [text(value)],
});
const contents = (attrs: Fields): StoredNode => ({ type: 'contents', attrs });
const figure = (id: string, caption: string): StoredNode => ({
  type: 'figure',
  attrs: { id, alt: caption, width: 10, height: 10 },
  content: [{ type: 'caption', content: [text(caption)] }],
});

const fileOf = (...content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: null, content }],
});

const documentOf = (file: DocumentFile, options: DocxOptions = {}) =>
  readZipParts(writeDocx(file, options)).get('word/document.xml') ?? '';

// Each paragraph's style and text, in order.
const paragraphs = (xml: string) =>
  (xml.match(/<w:p>.*?<\/w:p>/g) ?? []).map((paragraph) => [
    /<w:pStyle w:val="(\w+)"\/>/.exec(paragraph)?.[1] ?? '',
    [...paragraph.matchAll(/<w:t xml:space="preserve">([^<]*)<\/w:t>/g)].map(([, t]) => t).join(''),
  ]);

const HEADINGS = [
  heading('h-one', 1, 'Rivers'),
  heading('h-two', 2, 'Banks'),
  heading('h-three', 3, 'Reeds'),
];

describe('lists of contents', () => {
  it('DOCE-FORMAT-5.13 writes a table of contents’ entries as the editor shows them, to its depth', () => {
    const xml = documentOf(fileOf(contents({ kind: 'toc', depth: 2 }), ...HEADINGS));
    expect(paragraphs(xml).slice(0, 3)).toEqual([
      ['TOCHeading', 'Table of Contents'],
      ['TOC1', '1. Rivers'],
      ['TOC2', '1.1. Banks'],
    ]);
    expect(xml).toContain(
      String.raw`<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \o &quot;1-2&quot; \h \z \u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`,
    );
    // The field ends after the last entry, before the headings.
    const end = xml.indexOf('<w:fldChar w:fldCharType="end"/>');
    expect(end).toBeGreaterThan(xml.indexOf('1.1. Banks'));
    expect(end).toBeLessThan(xml.indexOf('<w:pStyle w:val="Heading1"/>'));
  });

  it('DOCE-FORMAT-5.13 links each entry to a bookmark on what it names', () => {
    const xml = documentOf(fileOf(contents({ kind: 'toc' }), ...HEADINGS));
    expect(xml).toContain(
      '<w:hyperlink w:anchor="_h_one"><w:r><w:t xml:space="preserve">1. Rivers',
    );
    expect(xml).toMatch(
      /<w:bookmarkStart w:id="\d+" w:name="_h_one"\/><w:r><w:t xml:space="preserve">Rivers/,
    );
  });

  it('DOCE-FORMAT-5.13 builds a list of figures from their caption style, its entries numbered', () => {
    const xml = documentOf(fileOf(contents({ kind: 'figures' }), figure('f-1', 'Delta')));
    expect(paragraphs(xml).slice(0, 2)).toEqual([
      ['TOCHeading', 'Table of Figures'],
      ['TableofFigures', 'Figure 1 - Delta'],
    ]);
    expect(xml).toContain(String.raw` TOC \h \z \t &quot;caption,1&quot; `);
  });

  it('DOCE-FORMAT-5.13 shows what an empty list shows, and the host’s words', () => {
    const xml = documentOf(fileOf(contents({ kind: 'tables' })), {
      contentsLabels: { tables: { title: 'Tabellen' } },
    });
    expect(paragraphs(xml).slice(0, 2)).toEqual([
      ['TOCHeading', 'Tabellen'],
      ['TableofFigures', 'No tables found.'],
    ]);
  });

  it('DOCE-FORMAT-5.13 writes a list Word cannot build as its entries alone', () => {
    const math: StoredNode = { type: 'mathBlock', attrs: { source: 'x' } };
    const xml = documentOf(fileOf(contents({ kind: 'equations' }), math));
    expect(xml.slice(0, xml.indexOf('x</w:t>'))).not.toContain('<w:fldChar');
    expect(paragraphs(xml)[0]).toEqual(['TOCHeading', 'Table of Equations']);
  });

  it('DOCE-FORMAT-5.13 leaves out a list of a kind it does not know, and reports it', () => {
    const left: LeftOutNode[] = [];
    const xml = documentOf(fileOf(contents({ kind: 'hosted' })), {
      onLeftOut: (node) => left.push(node),
    });
    expect(xml).not.toContain('TOCHeading');
    expect(left).toEqual([{ type: 'contents', reason: 'unknown' }]);
  });

  it('DOCE-FORMAT-5.13 styles the entries from the template’s list levels', () => {
    const template = {
      formatVersion: 1 as const,
      id: 'lists',
      styles: { contents: { levels: [{ size: '14pt' }, { indentation: '1cm' }] } },
    };
    const styles =
      readZipParts(writeDocx(fileOf(contents({ kind: 'toc' })), { template })).get(
        'word/styles.xml',
      ) ?? '';
    const styleOf = (id: string) =>
      new RegExp(`<w:style [^>]*w:styleId="${id}">.*?</w:style>`).exec(styles)?.[0] ?? '';
    expect(styleOf('TOC1')).toContain('<w:sz w:val="28"/>');
    expect(styleOf('TOC2')).toContain('<w:ind w:left="567"/>');
    expect(styleOf('TableofFigures')).toContain('<w:name w:val="table of figures"/>');
  });
});

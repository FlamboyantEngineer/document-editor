// @vitest-environment node
// Crafted corner cases written to a word processing document: comments in footnotes, paragraph
// numbering switched off, signatures, variable values, objects in page regions and nodes the
// writer does not know. Every case's parts are valid against the WordprocessingML schema.

import { describe, expect, it } from 'vitest';
import { countMatches, readZipParts } from '../../../test/docx-parts.js';
import { wordSchemaErrors } from '../../../test/word-schema.js';
import type { DocumentFile, StoredNode } from './document-format.js';
import { type DocxOptions, writeDocx } from './docx.js';
import type { LeftOutNode } from './left-out.js';

const text = (value: string, thread?: string): StoredNode => {
  const node: StoredNode = { type: 'text', text: value };
  if (thread) node.marks = [{ type: 'comment', attrs: { thread } }];
  return node;
};
const paragraph = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });
const footnote = (id: string, ...content: StoredNode[]): StoredNode => ({
  type: 'footnote',
  attrs: { id },
  content,
});
const table = (cell: string): StoredNode => ({
  type: 'table',
  content: [
    { type: 'caption', content: [text(`About ${cell}`)] },
    { type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph(text(cell))] }] },
  ],
});
const documentOf = (...content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: null, content }],
});
const threads = (...ids: string[]) => ({
  threads: ids.map((id) => ({
    id,
    state: 'open' as const,
    entries: [
      { author: 'p1', text: `About ${id}` },
      { author: 'p2', text: 'A reply' },
    ],
  })),
});

const CASES = {
  'comment in a footnote': [
    documentOf(paragraph(text('Plain text'), footnote('n1', text('noted', 't1')))),
    { comments: threads('t1') },
  ],
  'comment from the body into a footnote': [
    documentOf(paragraph(text('spans', 't2'), footnote('n2', text('into the note', 't2')))),
    { comments: threads('t2') },
  ],
  'comment on a footnote in a caption': [
    documentOf({
      type: 'figure',
      attrs: { alt: 'A pond', width: 40, height: 30 },
      content: [{ type: 'caption', content: [text('Pond'), footnote('n3', text('Seen', 't3'))] }],
    }),
    { comments: threads('t3') },
  ],
  'paragraph levels under the base template': [
    documentOf(
      { type: 'heading', attrs: { level: 1 }, content: [text('Heading')] },
      paragraph(text('First')),
      { type: 'paragraph', attrs: { level: 2 }, content: [text('Second')] },
      { type: 'paragraph', attrs: { level: 3, style: 'note' }, content: [text('Third')] },
    ),
    {
      template: {
        formatVersion: 1,
        id: 'custom-styles',
        styles: { custom: { note: { italic: true } } },
      },
    },
  ],
  signature: [
    documentOf(
      paragraph(
        text('Signed by '),
        { type: 'signature', attrs: { person: 'u1', label: 'Alex Doe', revision: 'r1' } },
        text(' and '),
        { type: 'signature', attrs: { person: 'u2', label: '' } },
      ),
    ),
    {},
  ],
  variables: [
    {
      formatVersion: 1,
      values: { 'document.owner': 'Sam Roe', 'document.title': 'Stored title' },
      sections: [
        {
          name: null,
          header: { content: [paragraph(text('{{document.title}} by {{document.owner}}'))] },
          content: [
            paragraph(
              text('Owner '),
              { type: 'variable', attrs: { key: 'document.owner' } },
              text(', title '),
              { type: 'variable', attrs: { key: 'document.title' } },
              text(', status '),
              { type: 'variable', attrs: { key: 'document.status' } },
              text(', member '),
              { type: 'variable', attrs: { key: 'constructor' } },
            ),
          ],
        },
      ],
    },
    { values: { variable: (key) => (key === 'document.title' ? 'Host title' : null) } },
  ],
  'objects in a page footer': [
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          footer: {
            content: [
              table('In the footer'),
              { type: 'mathBlock', attrs: { source: 'x^2' } },
              paragraph(text('Page {{page.current}}')),
            ],
          },
          content: [table('First in the body'), { type: 'mathBlock', attrs: { source: 'y' } }],
        },
      ],
    },
    {},
  ],
} satisfies Readonly<Record<string, readonly [DocumentFile, DocxOptions]>>;

const written = new Map(
  Object.entries(CASES).map(([name, [file, options]]) => [
    name,
    readZipParts(writeDocx(file, options)),
  ]),
);
const partOf = (name: string, path = 'word/document.xml') => written.get(name)?.get(path) ?? '';

describe('crafted cases in Word', () => {
  it('DOCE-FORMAT-5.2 writes every part of every case valid against the schema', async () => {
    expect(await wordSchemaErrors(written)).toEqual([]);
  });

  it('DOCE-FORMAT-5.7 puts a thread on a footnote’s text around the footnote’s reference', () => {
    const notes = partOf('comment in a footnote', 'word/footnotes.xml');
    expect(notes).toContain('noted');
    expect(notes).not.toMatch(/<w:comment(RangeStart|RangeEnd|Reference) /);
    const body = partOf('comment in a footnote');
    expect(body).toMatch(
      /<w:commentRangeStart w:id="0"\/><w:commentRangeStart w:id="1"\/><w:r><w:rPr><w:rStyle w:val="FootnoteReference"\/><\/w:rPr><w:footnoteReference w:id="1"\/><\/w:r><w:commentRangeEnd w:id="0"\/>/,
    );
    expect(countMatches(body, /<w:commentReference /)).toBe(2);
    expect(countMatches(partOf('comment in a footnote', 'word/comments.xml'), /<w:comment /)).toBe(
      2,
    );
  });

  it('DOCE-FORMAT-5.7 ends a thread from the body into a footnote after the reference', () => {
    const body = partOf('comment from the body into a footnote');
    expect(body.indexOf('<w:commentRangeStart w:id="0"/>')).toBeLessThan(body.indexOf('spans'));
    expect(body.indexOf('<w:commentRangeEnd w:id="0"/>')).toBeGreaterThan(
      body.indexOf('<w:footnoteReference w:id="1"/>'),
    );
    const notes = partOf('comment from the body into a footnote', 'word/footnotes.xml');
    expect(notes).not.toContain('<w:comment');
    const caption = partOf('comment on a footnote in a caption');
    expect(caption).toMatch(/<w:commentRangeStart w:id="0"\/>.*<w:footnoteReference /);
  });

  it('DOCE-FORMAT-5.5 numbers no paragraph where the scope’s paragraph numbering is off', () => {
    const body = partOf('paragraph levels under the base template');
    const numbered = (word: string) =>
      new RegExp(`<w:numPr>(?:(?!</w:p>).)*?>${word}</w:t>`).test(body);
    expect(numbered('Heading')).toBe(true);
    expect(numbered('First')).toBe(false);
    expect(numbered('Second')).toBe(false);
    // A custom style cannot tell the paragraph's level, so its place in the paragraphs' numbering
    // does, on levels that show nothing.
    expect(numbered('Third')).toBe(true);
    const numbering = partOf('paragraph levels under the base template', 'word/numbering.xml');
    const paragraphs = /<w:name w:val="Paragraphs"\/>(.*?)<\/w:abstractNum>/.exec(numbering)?.[1];
    expect(paragraphs).not.toMatch(/<w:lvlText w:val="[^"]/);
  });

  it('DOCE-FORMAT-5.2 writes a signature as its signer’s name on an underlined line', () => {
    const body = partOf('signature');
    expect(body).toContain(
      '<w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">Alex Doe</w:t></w:r>',
    );
    expect(body).toContain(
      `<w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">${' '.repeat(24)}</w:t></w:r>`,
    );
  });

  it('DOCE-FORMAT-5.3 writes a variable as the host’s value, else the stored one, else nothing', () => {
    const body = partOf('variables');
    const valueOf = (key: string) =>
      new RegExp(
        `variable:${key}"/>(?:<w:showingPlcHdr/>)?</w:sdtPr><w:sdtContent><w:r><w:t xml:space="preserve">([^<]*)<`,
      ).exec(body)?.[1];
    expect(valueOf('document.owner')).toBe('Sam Roe');
    expect(valueOf('document.title')).toBe('Host title');
    expect(valueOf('document.status')).toBe('');
    // Only a key of the stored record's own is its value.
    expect(valueOf('constructor')).toBe('');
    expect(body).not.toContain('{{');
    const header =
      [...(written.get('variables') ?? [])].find(([path]) => path.startsWith('word/header'))?.[1] ??
      '';
    expect(header).toContain('>Host title<');
    expect(header).toContain('>Sam Roe<');
  });

  it('DOCE-FORMAT-5.6 counts no table or equation of a page region', () => {
    const parts = written.get('objects in a page footer') ?? new Map<string, string>();
    const footer = [...parts].find(([path]) => /^word\/footer\d+\.xml$/.test(path))?.[1] ?? '';
    expect(footer).toContain('About In the footer');
    expect(footer).not.toContain('TableCaptionLabel');
    expect(footer).not.toContain('<w:tab/>');
    expect(footer).toContain('w:instr=" PAGE "');
    const body = partOf('objects in a page footer');
    expect(body).toContain('>Table 1 - </w:t>');
    expect(body).toContain('<w:tab/></w:r><w:r><w:t xml:space="preserve">(Eq. 1.)</w:t>');
  });

  it('DOCE-FORMAT-5.3 reports a node it does not know and has nothing of to write', () => {
    const leftOut: LeftOutNode[] = [];
    const file = documentOf(
      paragraph(text('Before '), { type: 'sticker', attrs: { name: 'star' } }),
      { type: 'gallery', attrs: { size: 3 } },
      { type: 'aside', content: [paragraph(text('Kept'))] },
    );
    const body =
      readZipParts(writeDocx(file, { onLeftOut: (node) => leftOut.push(node) })).get(
        'word/document.xml',
      ) ?? '';
    expect(body).toContain('>Kept</w:t>');
    expect(leftOut).toEqual([
      { type: 'sticker', reason: 'unknown' },
      { type: 'gallery', reason: 'unknown' },
    ]);
  });
});

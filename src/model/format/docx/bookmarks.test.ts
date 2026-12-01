// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readZipParts } from '../../../../test/docx-parts.js';
import type { DocumentFile, StoredMark, StoredNode } from '../document-format.js';
import { writeDocx } from '../docx.js';
import { bookmarkName } from './bookmarks.js';

const marked = (text: string, mark: StoredMark): StoredNode => ({
  type: 'text',
  text,
  marks: [mark],
});

// The document part of a document holding blocks.
function documentXml(...content: StoredNode[]): string {
  const file: DocumentFile = { formatVersion: 1, sections: [{ name: null, content }] };
  return readZipParts(writeDocx(file)).get('word/document.xml') ?? '';
}

const target: StoredNode = {
  type: 'heading',
  attrs: { level: 1, id: 'aB3d-9' },
  content: [{ type: 'text', text: 'Target' }],
};

describe('internal links', () => {
  it('DOCE-FORMAT-5.10 marks an element a link points at and links to it inside the document', () => {
    const xml = documentXml(target, {
      type: 'paragraph',
      content: [marked('see', { type: 'link', attrs: { href: '#aB3d-9' } })],
    });
    expect(xml).toContain(
      '<w:bookmarkStart w:id="1" w:name="_aB3d_9"/><w:r><w:t xml:space="preserve">Target</w:t></w:r><w:bookmarkEnd w:id="1"/>',
    );
    expect(xml).toContain(
      '<w:hyperlink w:anchor="_aB3d_9"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/>',
    );
    expect(xml).not.toContain('r:id="rIdLink');
  });

  it('DOCE-FORMAT-5.10 links a reference to an element of the document, in its own formats', () => {
    const reference = marked('Section 1', {
      type: 'reference',
      attrs: { referenceType: 'internal-heading', target: 'aB3d-9' },
    });
    const xml = documentXml({ type: 'paragraph', content: [reference] }, target);
    expect(xml).toContain(
      '<w:hyperlink w:anchor="_aB3d_9"><w:r><w:t xml:space="preserve">Section 1</w:t>',
    );
    expect(xml).toContain('w:name="_aB3d_9"');
  });

  it('DOCE-FORMAT-5.10 leaves a broken reference, a citation of another document and a block nothing points at as they were', () => {
    const broken = marked('gone', { type: 'reference', attrs: { target: 'aB3d-9', broken: true } });
    const other = marked('other', {
      type: 'reference',
      attrs: { referenceType: 'document', target: 'aB3d-9' },
    });
    const xml = documentXml({ type: 'paragraph', content: [broken, other] }, target);
    expect(xml).not.toContain('<w:hyperlink');
    expect(xml).not.toContain('<w:bookmarkStart');
  });

  it('DOCE-FORMAT-5.10 marks a captioned object at its caption, once', () => {
    const table: StoredNode = {
      type: 'table',
      attrs: { id: 'tbl1' },
      content: [
        { type: 'caption', content: [{ type: 'text', text: 'Sizes' }] },
        {
          type: 'tableRow',
          content: [
            {
              type: 'tableCell',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }],
            },
          ],
        },
      ],
    };
    const link = marked('t', { type: 'link', attrs: { href: '#tbl1' } });
    const xml = documentXml(table, { type: 'paragraph', content: [link, link] });
    expect(xml.match(/<w:bookmarkStart /g)).toHaveLength(1);
    expect(xml).toMatch(
      /<w:pStyle w:val="TableCaption"\/>.*?<\/w:pPr><w:bookmarkStart w:id="1" w:name="_tbl1"\/>/,
    );
  });

  it('DOCE-FORMAT-5.10 names a bookmark as Word allows', () => {
    expect(bookmarkName('x'.repeat(60))).toHaveLength(40);
    expect(bookmarkName('a b/c')).toBe('_a_b_c');
  });
});

describe('right-to-left runs', () => {
  it('DOCE-FORMAT-5.4 marks a run of right-to-left letters right to left', () => {
    const xml = documentXml({
      type: 'paragraph',
      content: [
        { type: 'text', text: 'שלום', marks: [{ type: 'bold' }] },
        { type: 'text', text: ' and' },
      ],
    });
    expect(xml).toContain(
      '<w:rPr><w:b/><w:bCs/><w:rtl/></w:rPr><w:t xml:space="preserve">שלום</w:t>',
    );
    expect(xml).toContain('<w:r><w:t xml:space="preserve"> and</w:t>');
  });
});

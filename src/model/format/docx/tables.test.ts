// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readZipParts } from '../../../../test/docx-parts.js';
import type { Fields } from '../../../utils/value-guards.js';
import type { DocumentFile, StoredNode } from '../document-format.js';
import { writeDocx } from '../docx.js';
import { alignParagraphs, colorRuns } from './direct-properties.js';

const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const cell = (text: string, attrs: Fields = {}, type = 'tableCell'): StoredNode => ({
  type,
  attrs,
  content: [paragraph(text)],
});
const row = (...cells: StoredNode[]): StoredNode => ({ type: 'tableRow', content: cells });

// The document part of a document holding one table, in a direction.
function tableXml(table: StoredNode, direction?: 'rtl'): string {
  const file: DocumentFile = {
    formatVersion: 1,
    direction: direction ?? null,
    sections: [{ name: null, content: [table] }],
  };
  const xml = readZipParts(writeDocx(file)).get('word/document.xml') ?? '';
  return /<w:tbl>.*<\/w:tbl>/.exec(xml)?.[0] ?? '';
}

describe('table widths', () => {
  it('DOCE-FORMAT-5.9 shares the text width among the columns a table stores no width for', () => {
    const xml = tableXml({ type: 'table', content: [row(cell('A'), cell('B'))] });
    // A4 less the base template’s one-inch margins: 9026 twips, half each.
    expect(xml).toContain('<w:tblGrid><w:gridCol w:w="4513"/><w:gridCol w:w="4513"/></w:tblGrid>');
    expect(xml).toContain('<w:tblW w:w="9026" w:type="dxa"/>');
    expect(xml).toContain('<w:tblLayout w:type="fixed"/>');
  });

  it('DOCE-FORMAT-5.9 keeps the stored widths and shares the rest', () => {
    const xml = tableXml({
      type: 'table',
      content: [row(cell('A', { colwidth: [100] }), cell('B'), cell('C'))],
    });
    expect(xml).toContain('<w:gridCol w:w="1500"/><w:gridCol w:w="3763"/><w:gridCol w:w="3763"/>');
  });
});

describe('stored spans', () => {
  it('DOCE-FORMAT-5.9 writes a stored span past the limit as the most a cell spans', () => {
    // A writer takes a stored file as it is, without the reader's checks (`readDocumentFile`).
    const xml = tableXml({
      type: 'table',
      content: [row(cell('Wide', { colspan: 1e9 })), row(cell('A', { colspan: 1e308 }))],
    });
    expect(xml.match(/<w:gridCol /g)).toHaveLength(1000);
    expect(xml).toContain('<w:gridSpan w:val="1000"/>');
  });
});

const lines = (border?: string) =>
  /<w:tblBorders>.*?<\/w:tblBorders>/.exec(
    tableXml({ type: 'table', attrs: border ? { border } : {}, content: [row(cell('x'))] }),
  )?.[0] ?? '';

describe('table lines', () => {
  it('DOCE-FORMAT-5.9 draws a table’s lines in the template’s border', () => {
    expect(lines()).not.toContain('w:val="nil"');
    expect(lines()).toContain('<w:insideV w:val="single"');
  });

  it('DOCE-FORMAT-5.9 draws no lines for a borderless table, rows only for one ruled by rows', () => {
    expect(lines('table-border-none').match(/w:val="nil"/g)).toHaveLength(6);
    const rows = lines('table-border-horizontal');
    expect(rows).toContain('<w:insideH w:val="single"');
    expect(rows).toContain('<w:top w:val="single"');
    expect(rows).toContain('<w:left w:val="nil"/>');
    expect(rows).toContain('<w:insideV w:val="nil"/>');
    expect(lines('table-border-1px')).toContain('w:sz="6"');
  });
});

describe('cells', () => {
  it('DOCE-FORMAT-5.9 aligns a cell’s paragraphs and colors its text as the cell sets', () => {
    const xml = tableXml({
      type: 'table',
      content: [row(cell('right', { align: 'right', color: '#cc0000' }), cell('left'))],
    });
    const [right = '', left = ''] = xml.split('</w:tc>');
    expect(right).toContain('<w:jc w:val="right"/>');
    expect(right).toContain('<w:color w:val="CC0000"/>');
    expect(left).not.toContain('<w:jc ');
    expect(left).not.toContain('<w:color ');
  });

  it('DOCE-FORMAT-5.9 sets a cell in the middle unless it says otherwise, and a row’s least height', () => {
    const xml = tableXml({
      type: 'table',
      content: [row(cell('a', { rowHeight: 40 }), cell('b', { verticalAlign: 'top' }))],
    });
    expect(xml).toContain('<w:trPr><w:trHeight w:val="600" w:hRule="atLeast"/></w:trPr>');
    expect(xml).toContain('<w:vAlign w:val="center"/>');
    expect(xml).toContain('<w:vAlign w:val="top"/>');
  });

  it('DOCE-FORMAT-5.9 repeats a tall header row and keeps its height', () => {
    const xml = tableXml({
      type: 'table',
      content: [row(cell('H', { rowHeight: 20 }, 'tableHeader')), row(cell('x'))],
    });
    expect(xml).toContain(
      '<w:trPr><w:trHeight w:val="300" w:hRule="atLeast"/><w:tblHeader/></w:trPr>',
    );
  });

  it('DOCE-FORMAT-5.9 orders a table’s columns right to left in a right-to-left document', () => {
    expect(tableXml({ type: 'table', content: [row(cell('x'))] }, 'rtl')).toContain(
      '<w:tblPr><w:bidiVisual/>',
    );
  });
});

describe('cell text', () => {
  it('DOCE-FORMAT-5.9 keeps a paragraph’s own alignment and puts the cell’s in Word’s order', () => {
    expect(alignParagraphs('<w:p><w:r/></w:p>', 'center')).toBe(
      '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r/></w:p>',
    );
    expect(
      alignParagraphs(
        '<w:p><w:pPr><w:pStyle w:val="X"/><w:outlineLvl w:val="0"/></w:pPr></w:p>',
        'right',
      ),
    ).toBe(
      '<w:p><w:pPr><w:pStyle w:val="X"/><w:jc w:val="right"/><w:outlineLvl w:val="0"/></w:pPr></w:p>',
    );
    const own = '<w:p><w:pPr><w:jc w:val="left"/></w:pPr></w:p>';
    expect(alignParagraphs(own, 'center')).toBe(own);
  });

  it('DOCE-FORMAT-5.9 colors runs without a color of their own, but not links', () => {
    expect(colorRuns('<w:r><w:t>a</w:t></w:r>', 'FF0000')).toBe(
      '<w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t>a</w:t></w:r>',
    );
    expect(colorRuns('<w:r><w:rPr><w:b/><w:sz w:val="20"/></w:rPr></w:r>', 'FF0000')).toBe(
      '<w:r><w:rPr><w:b/><w:color w:val="FF0000"/><w:sz w:val="20"/></w:rPr></w:r>',
    );
    const link = '<w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr></w:r>';
    expect(colorRuns(link, 'FF0000')).toBe(link);
  });
});

describe('tables in page regions', () => {
  it('DOCE-FORMAT-5.9 gives a footer’s table no room inside its cells', () => {
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [{ name: null, content: [paragraph('Body')] }],
    };
    const footer = { content: [{ type: 'table', content: [row(cell('Page'))] }] };
    const written = readZipParts(
      writeDocx(file, { template: { formatVersion: 1, id: 'f', footer } }),
    );
    const part = [...written.entries()].find(([path]) => path.startsWith('word/footer'))?.[1] ?? '';
    expect(part).toContain(
      '<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>',
    );
    expect(written.get('word/document.xml')).not.toContain('<w:tblCellMar>');
  });
});

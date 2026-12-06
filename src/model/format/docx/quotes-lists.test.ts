// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readZipParts } from '../../../../test/docx-parts.js';
import { readDocx } from '../../../import/docx/read-docx.js';
import type { DocumentFile, StoredMark, StoredNode } from '../document-format.js';
import { writeDocx } from '../docx.js';
import type { TemplateFile } from '../template-format.js';

const text = (value: string, marks?: StoredMark[]): StoredNode => {
  const node: StoredNode = { type: 'text', text: value };
  if (marks) node.marks = marks;
  return node;
};
const paragraph = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });
const quote = (...content: StoredNode[]): StoredNode => ({ type: 'blockquote', content });
const item = (content: StoredNode[], checked?: boolean): StoredNode => {
  const node: StoredNode = { type: 'listItem' };
  if (checked !== undefined) node.attrs = { checked };
  node.content = content;
  return node;
};
const bullets = (...items: StoredNode[]): StoredNode => ({ type: 'bulletList', content: items });

const fileOf = (...content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: null, content }],
});

// A template whose quotes stand in 2em of 10pt text: 20pt, 400 twips.
const TEMPLATE: TemplateFile = {
  formatVersion: 1,
  id: 'quotes',
  styles: {
    paragraph: { size: '10pt' },
    list: { indentation: '18pt' },
    blocks: { quoteIndent: '2em' },
    codeBlock: { font: 'Fira Code', size: '9pt' },
  },
};

const written = (file: DocumentFile, template = TEMPLATE) =>
  readZipParts(writeDocx(file, { template }));
const body = (file: DocumentFile) => written(file).get('word/document.xml') ?? '';

// Each paragraph of a document part, in order.
const paragraphs = (xml: string) => xml.match(/<w:p>.*?<\/w:p>/g) ?? [];

describe('quotes', () => {
  it('DOCE-FORMAT-5.4 sets the quote style in by the template’s indent on both sides, upright', () => {
    const styles = written(fileOf(paragraph(text('x')))).get('word/styles.xml') ?? '';
    const style = /<w:style [^>]*w:styleId="Quote">.*?<\/w:style>/.exec(styles)?.[0] ?? '';
    expect(style).toContain('<w:ind w:left="400" w:right="400"/>');
    expect(style).not.toContain('<w:i/>');
  });

  it('DOCE-FORMAT-5.11 stands a quote inside a quote in by both indents', () => {
    const [outer = '', inner = ''] = paragraphs(
      body(fileOf(quote(paragraph(text('Outer')), quote(paragraph(text('Inner')))))),
    );
    expect(outer).toContain('<w:pStyle w:val="Quote"/><w:ind w:left="400" w:right="400"/>');
    expect(inner).toContain('<w:pStyle w:val="Quote"/><w:ind w:left="800" w:right="800"/>');
  });

  it('DOCE-FORMAT-5.11 keeps a list’s level indent inside a quote and adds the quote’s', () => {
    const list = bullets(item([paragraph(text('One')), paragraph(text('More'))]));
    const [first = '', more = ''] = paragraphs(body(fileOf(quote(list))));
    // 18pt is 360 twips, and the marker hangs 360 before the text.
    expect(first).toMatch(
      /<w:numPr>.*<\/w:numPr><w:ind w:left="760" w:hanging="360" w:right="400"\/>/,
    );
    expect(more).toContain('<w:ind w:left="760" w:right="400"/>');
    expect(more).not.toContain('<w:numPr>');
  });

  it('DOCE-FORMAT-5.11 sets a table in a quote in from its leading edge, its cells as they are', () => {
    const table: StoredNode = {
      type: 'table',
      content: [
        { type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph(text('c'))] }] },
      ],
    };
    const xml = body(fileOf(quote(table)));
    expect(xml).toMatch(/<w:tblW [^>]*\/><w:tblInd w:w="400" w:type="dxa"\/>/);
    // The base page's text width, 9026 twips, less the quote's indent on each side.
    expect(xml).toContain('<w:gridCol w:w="8226"/>');
    const cell = /<w:tc>.*?<\/w:tc>/.exec(xml)?.[0] ?? '';
    expect(cell).not.toContain('<w:ind ');
  });

  it('DOCE-FORMAT-5.11 sets code in a quote in by the quote’s indent', () => {
    const code: StoredNode = { type: 'codeBlock', content: [text('let a')] };
    const xml = body(fileOf(quote(code)));
    expect(xml).toContain('<w:pStyle w:val="Code"/><w:ind w:left="400" w:right="400"/>');
  });
});

const numId = (xml: string) => /<w:numId w:val="(\d+)"\/>/.exec(xml)?.[1];

describe('checklists', () => {
  const checklist = bullets(
    item([paragraph(text('Done'))], true),
    item([paragraph(text('Open'))], false),
    item([paragraph(text('Plain'))]),
  );

  it('DOCE-FORMAT-5.5 shows a checklist item’s box in place of its bullet and strikes a ticked one', () => {
    const parts = written(fileOf(checklist));
    const [done = '', open = '', plain = ''] = paragraphs(parts.get('word/document.xml') ?? '');
    expect(numId(done)).toBe(numId(open));
    expect(numId(done)).not.toBe(numId(plain));
    expect(done).toContain('<w:t xml:space="preserve">☒ </w:t>');
    expect(done).toContain('<w:rPr><w:strike/></w:rPr><w:t xml:space="preserve">Done</w:t>');
    expect(open).not.toContain('<w:strike/>');
    const numbering = parts.get('word/numbering.xml') ?? '';
    const boxNumber = new RegExp(`<w:num w:numId="${numId(done) ?? ''}">.*?</w:num>`).exec(
      numbering,
    )?.[0];
    expect(boxNumber).toContain(
      '<w:numFmt w:val="none"/><w:suff w:val="nothing"/><w:lvlText w:val=""/>',
    );
  });

  it('DOCE-IMPORT-2.3 reads a ticked item back without the strikethrough the writer drew', async () => {
    const struck = bullets(
      item([paragraph(text('Done')), paragraph(text('Also done'))], true),
      item([paragraph(text('Kept struck', [{ type: 'strike' }]))]),
    );
    const read = await readDocx(writeDocx(fileOf(struck), { template: TEMPLATE }), {
      template: TEMPLATE,
    });
    if (!read.ok) throw new Error(read.error.message);
    expect(read.value.file.sections[0]?.content).toEqual([struck]);
  });
});

describe('text', () => {
  it('DOCE-FORMAT-5.11 writes a tab and a line break in text as the word processor’s own', () => {
    const xml = body(fileOf(paragraph(text('a\tb\nc'))));
    expect(xml).toContain(
      '<w:t xml:space="preserve">a</w:t><w:tab/><w:t xml:space="preserve">b</w:t><w:br/><w:t xml:space="preserve">c</w:t>',
    );
  });

  it('DOCE-FORMAT-5.4 DOCE-FORMAT-5.11 sets inline code in the code’s font and size', () => {
    const parts = written(fileOf(paragraph(text('x', [{ type: 'code' }]))));
    expect(parts.get('word/document.xml')).toContain(
      '<w:rPr><w:rStyle w:val="InlineCode"/><w:rFonts w:ascii="Fira Code" w:hAnsi="Fira Code" w:cs="Fira Code"/></w:rPr>',
    );
    const styles = parts.get('word/styles.xml') ?? '';
    const style = /<w:style [^>]*w:styleId="InlineCode">.*?<\/w:style>/.exec(styles)?.[0] ?? '';
    expect(style).toContain('<w:sz w:val="18"/>');
  });

  it('DOCE-IMPORT-2.2 reads inline code back in a font that is not monospace', async () => {
    const file = fileOf(paragraph(text('Run '), text('make', [{ type: 'code' }])));
    const read = await readDocx(writeDocx(file, { template: TEMPLATE }), { template: TEMPLATE });
    if (!read.ok) throw new Error(read.error.message);
    expect(read.value.file.sections[0]?.content).toEqual(file.sections[0]?.content);
    expect(read.value.warnings.map((warning) => warning.code)).not.toContain('formatting-left-out');
  });
});

// @vitest-environment node
// Shapes of Word markup that other word processors and hand-made files write, and that the reader
// must take in without failing the editor: each document read is read back by the editor.
import { describe, expect, it } from 'vitest';
import { buildDocx, paragraph, run } from '../../../test/fixtures/docx/build-docx-fixture.js';
import type { StoredNode } from '../../model/format/document-format.js';
import { readDocumentFile } from '../../model/format/document-format-convert.js';
import { createDocumentSchema } from '../../model/schema/document-schema.js';
import { type DocxRead, type DocxReadOptions, readDocx } from './read-docx.js';

type Read = Extract<DocxRead, { ok: true }>;

const schema = createDocumentSchema();

// The body read, checked to read in the editor with no problem (DOCE-IMPORT-2.9).
async function read(body: string, options: DocxReadOptions = {}): Promise<Read> {
  const result = await readDocx(buildDocx({ body }), options);
  if (!result.ok) throw new Error(result.message);
  expect(readDocumentFile(result.file, schema).problems).toEqual([]);
  return result;
}

const blocks = (result: Read) => result.file.sections[0]?.content ?? [];
const warnings = (result: Read) =>
  result.warnings.map(({ code, detail, count }) => ({ code, detail, count }));
const para = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

describe('shapes of Word markup the reader takes in', () => {
  it('DOCE-IMPORT-2.4 leaves out a table with no cell, with a warning, and the document reads', async () => {
    const result = await read(
      [
        paragraph(run('Before')),
        '<w:tbl><w:tblGrid><w:gridCol w:w="1500"/></w:tblGrid></w:tbl>',
        '<w:tbl><w:tr/><w:tr><w:trPr/></w:tr></w:tbl>',
        paragraph(run('After')),
      ].join(''),
    );
    expect(blocks(result)).toEqual([para('Before'), para('After')]);
    expect(warnings(result)).toEqual([
      { code: 'content-left-out', detail: 'empty table', count: 2 },
    ]);
  });

  it('DOCE-IMPORT-2.4 reads rows and cells wrapped in content controls and custom markup', async () => {
    const cell = (text: string) => `<w:tc>${paragraph(run(text))}</w:tc>`;
    const result = await read(
      `<w:tbl><w:tblGrid><w:gridCol w:w="1500"/><w:gridCol w:w="1500"/></w:tblGrid>${[
        `<w:tr>${cell('a')}${cell('b')}</w:tr>`,
        `<w:sdt><w:sdtPr/><w:sdtContent><w:tr>${cell('c')}${cell('d')}</w:tr></w:sdtContent></w:sdt>`,
        `<w:customXml><w:tr><w:sdt><w:sdtContent>${cell('e')}</w:sdtContent></w:sdt><w:customXml>${cell('f')}</w:customXml></w:tr></w:customXml>`,
      ].join('')}</w:tbl>`,
    );
    const rows = (blocks(result)[0]?.content ?? []).slice(1);
    expect(rows.map((row) => (row.content ?? []).map((cell) => cell.content?.[0]))).toEqual([
      [para('a'), para('b')],
      [para('c'), para('d')],
      [para('e'), para('f')],
    ]);
  });

  it('DOCE-IMPORT-2.8 reads block-level alternative content, its choice or else its fallback', async () => {
    const alternative = (choice: string, fallback: string) =>
      `<mc:AlternateContent><mc:Choice Requires="w14">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;
    const result = await read(
      alternative(paragraph(run('Choice')), paragraph(run('Unused fallback'))) +
        alternative('', paragraph(run('Fallback'))),
    );
    expect(blocks(result)).toEqual([para('Choice'), para('Fallback')]);
  });

  it('DOCE-IMPORT-2.8 reads ruby base text and leaves out its annotation with a warning', async () => {
    const result = await read(
      paragraph(
        `${run('Read ')}<w:r><w:ruby><w:rubyPr/><w:rt><w:r><w:t>kan</w:t></w:r></w:rt><w:rubyBase><w:r><w:rPr><w:b/></w:rPr><w:t>漢</w:t></w:r></w:rubyBase></w:ruby></w:r>`,
      ),
    );
    expect(blocks(result)).toEqual([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Read ' },
          { type: 'text', text: '漢', marks: [{ type: 'bold' }] },
        ],
      },
    ]);
    expect(warnings(result)).toEqual([{ code: 'content-left-out', detail: 'ruby text', count: 1 }]);
  });

  it('DOCE-IMPORT-2.8 warns, naming the element, for markup it does not read that holds text', async () => {
    const result = await read(
      [
        paragraph(`${run('Kept')}<w:unknownWrapper><w:r><w:t>lost</w:t></w:r></w:unknownWrapper>`),
        '<w:unknownBlock><w:p><w:r><w:t>lost block</w:t></w:r></w:p></w:unknownBlock>',
        paragraph('<w:r><w:unknownRunChild><w:t>lost run text</w:t></w:unknownRunChild></w:r>'),
        '<w:bookmarkStart w:id="0" w:name="quiet"/><w:proofErr w:type="spellStart"/>',
      ].join(''),
    );
    expect(blocks(result)).toEqual([para('Kept'), { type: 'paragraph' }]);
    expect(warnings(result)).toEqual([
      { code: 'content-left-out', detail: 'w:unknownWrapper', count: 1 },
      { code: 'content-left-out', detail: 'w:unknownBlock', count: 1 },
      { code: 'content-left-out', detail: 'w:unknownRunChild', count: 1 },
    ]);
  });
});

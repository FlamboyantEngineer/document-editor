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
});

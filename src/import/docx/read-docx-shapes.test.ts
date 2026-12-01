// @vitest-environment node
// Shapes of Word markup that other word processors and hand-made files write, and that the reader
// must take in without failing the editor: each document read is read back by the editor.
import { describe, expect, it } from 'vitest';
import {
  buildDocx,
  type DocxFixture,
  paragraph,
  run,
} from '../../../test/fixtures/docx/build-docx-fixture.js';
import type { StoredNode } from '../../model/format/document-format.js';
import { readDocumentFile } from '../../model/format/document-format-convert.js';
import { createDocumentSchema } from '../../model/schema/document-schema.js';
import { type DocxRead, type DocxReadOptions, readDocx } from './read-docx.js';

type Read = Extract<DocxRead, { ok: true }>;

const schema = createDocumentSchema();

// The body read, checked to read in the editor with no problem (DOCE-IMPORT-2.9).
async function read(body: string | DocxFixture, options: DocxReadOptions = {}): Promise<Read> {
  const result = await readDocx(buildDocx(typeof body === 'string' ? { body } : body), options);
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

  describe('tracked changes beyond text', () => {
    const ann = 'w:id="9" w:author="Ann"';
    const markDeleted = (text: string, properties = '') =>
      `<w:p><w:pPr>${properties}<w:rPr><w:del ${ann}/></w:rPr></w:pPr>${run(text)}</w:p>`;
    const deletedRun = (text: string) =>
      `<w:del w:id="8" w:author="Ann"><w:r><w:delText>${text}</w:delText></w:r></w:del>`;
    const row = (text: string, change = '') =>
      `<w:tr>${change ? `<w:trPr>${change}</w:trPr>` : ''}<w:tc>${paragraph(run(text))}</w:tc></w:tr>`;
    const body = [
      markDeleted('Joined ', '<w:pStyle w:val="Quote"/>'),
      paragraph(run('to the next.')),
      `<w:p><w:pPr><w:rPr><w:del ${ann}/></w:rPr></w:pPr>${deletedRun('Gone entirely.')}</w:p>`,
      paragraph(
        run('Bold now.', '<w:b/><w:rPrChange w:id="7" w:author="Ann"><w:rPr/></w:rPrChange>'),
      ),
      markDeleted('Before a table stays.'),
      `<w:tbl>${row('kept')}${row('added', `<w:ins ${ann}/>`)}${row('removed', '<w:del w:id="5" w:author="Bob"/>')}</w:tbl>`,
    ].join('');

    it('DOCE-IMPORT-2.7 accepted: a deleted paragraph mark joins, a deleted row goes', async () => {
      const result = await read(body);
      expect(blocks(result).map((block) => block.type)).toEqual([
        'paragraph',
        'paragraph',
        'paragraph',
        'table',
      ]);
      expect(blocks(result).slice(0, 3)).toEqual([
        para('Joined to the next.'),
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Bold now.', marks: [{ type: 'bold' }] }],
        },
        para('Before a table stays.'),
      ]);
      const cells = (blocks(result)[3]?.content ?? [])
        .slice(1)
        .map((each) => each.content?.[0]?.content?.[0]);
      expect(cells).toEqual([para('kept'), para('added')]);
      expect(warnings(result)).toEqual([
        { code: 'review-left-out', detail: 'tracked change', count: 7 },
        { code: 'table-style-applied', detail: '', count: 1 },
      ]);
    });

    it('DOCE-IMPORT-2.7 kept: what cannot be a suggestion is applied with a warning, row changes are suggestions', async () => {
      const result = await read(body, {
        review: 'keep',
        newId: (() => {
          let next = 0;
          return () => `s${String((next += 1))}`;
        })(),
      });
      const [joined, bold, stays, table] = blocks(result);
      expect(joined).toEqual(para('Joined to the next.'));
      expect(bold).toEqual({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Gone entirely.',
            marks: [{ type: 'deletion', attrs: { id: 's1', author: 'Ann' } }],
          },
          { type: 'text', text: 'Bold now.', marks: [{ type: 'bold' }] },
        ],
      });
      expect(stays).toEqual(para('Before a table stays.'));
      const cells = (table?.content ?? []).slice(1).map((each) => each.content?.[0]?.content?.[0]);
      expect(cells).toEqual([
        para('kept'),
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'added',
              marks: [{ type: 'insertion', attrs: { id: 's2', author: 'Ann' } }],
            },
          ],
        },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'removed',
              marks: [{ type: 'deletion', attrs: { id: 's3', author: 'Bob' } }],
            },
          ],
        },
      ]);
      expect(warnings(result)).toEqual([
        { code: 'review-change-applied', detail: 'paragraph mark', count: 3 },
        { code: 'review-change-applied', detail: 'formatting', count: 1 },
        { code: 'review-change-applied', detail: 'table row', count: 2 },
        { code: 'table-style-applied', detail: '', count: 1 },
      ]);
    });
  });

  describe('lists', () => {
    const level = (ilvl: number, format: string, style = '') =>
      `<w:lvl w:ilvl="${String(ilvl)}"><w:start w:val="1"/><w:numFmt w:val="${format}"/>${style ? `<w:pStyle w:val="${style}"/>` : ''}</w:lvl>`;
    const numbering = [
      `<w:abstractNum w:abstractNumId="1">${level(0, 'decimal')}${level(1, 'lowerLetter')}</w:abstractNum>`,
      `<w:abstractNum w:abstractNumId="2">${level(0, 'bullet', 'ListBullet')}</w:abstractNum>`,
      `<w:abstractNum w:abstractNumId="3">${level(0, 'bullet', 'ListBullet2')}</w:abstractNum>`,
      `<w:abstractNum w:abstractNumId="4">${level(0, 'decimal')}${level(1, 'decimal', 'Step2')}</w:abstractNum>`,
      '<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>',
      '<w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>',
      '<w:num w:numId="3"><w:abstractNumId w:val="3"/></w:num>',
      '<w:num w:numId="4"><w:abstractNumId w:val="4"/></w:num>',
      '<w:num w:numId="5"><w:abstractNumId w:val="1"/></w:num>',
    ].join('');
    const styles = [
      ['ListBullet', 'List Bullet', '2'],
      ['ListBullet2', 'List Bullet 2', '3'],
      ['Step2', 'Step two', '4'],
      ['Steps', 'Steps', '1'],
    ]
      .map(
        ([id, name, numId]) =>
          `<w:style w:type="paragraph" w:styleId="${id ?? ''}"><w:name w:val="${name ?? ''}"/><w:pPr><w:numPr><w:numId w:val="${numId ?? ''}"/></w:numPr></w:pPr></w:style>`,
      )
      .join('');
    const item = (text: string, numId: string, ilvl = 0) =>
      paragraph(
        run(text),
        `<w:numPr><w:ilvl w:val="${String(ilvl)}"/><w:numId w:val="${numId}"/></w:numPr>`,
      );
    const styled = (text: string, style: string, ilvl?: number) =>
      paragraph(
        run(text),
        `<w:pStyle w:val="${style}"/>${ilvl === undefined ? '' : `<w:numPr><w:ilvl w:val="${String(ilvl)}"/></w:numPr>`}`,
      );
    interface ListShape {
      type: string | undefined;
      start: unknown;
      items: { text: string | undefined; nested: ListShape[] | undefined }[];
    }
    const listOf = (node: StoredNode | undefined): ListShape => ({
      type: node?.type,
      start: node?.attrs?.start,
      items: (node?.content ?? []).map((each) => ({
        text: each.content?.[0]?.content?.[0]?.text,
        nested: each.content?.slice(1).map(listOf),
      })),
    });

    it('DOCE-IMPORT-2.3 goes on counting a numbered list that resumes after other blocks', async () => {
      const result = await read({
        numbering,
        styles,
        body: [
          item('one', '1'),
          item('two', '1'),
          item('two-a', '1', 1),
          paragraph(run('Between')),
          item('three', '1'),
          item('three-a', '1', 1),
          paragraph(run('Between again')),
          item('four', '1'),
          item('other instance', '5'),
        ].join(''),
      });
      expect(
        blocks(result)
          .filter((block) => block.type.endsWith('List'))
          .map(listOf),
      ).toEqual([
        {
          type: 'orderedList',
          start: undefined,
          items: [
            { text: 'one', nested: [] },
            {
              text: 'two',
              nested: [
                { type: 'orderedList', start: undefined, items: [{ text: 'two-a', nested: [] }] },
              ],
            },
          ],
        },
        // The deeper level restarts after "three", as in Word.
        {
          type: 'orderedList',
          start: 3,
          items: [
            {
              text: 'three',
              nested: [
                { type: 'orderedList', start: undefined, items: [{ text: 'three-a', nested: [] }] },
              ],
            },
          ],
        },
        { type: 'orderedList', start: 4, items: [{ text: 'four', nested: [] }] },
        { type: 'orderedList', start: undefined, items: [{ text: 'other instance', nested: [] }] },
      ]);
    });

    it("DOCE-IMPORT-2.3 takes a list item's level from its style's numbering and Word's built-in list styles", async () => {
      const result = await read({
        numbering,
        styles,
        body: [
          styled('bullet', 'ListBullet'),
          styled('second-level bullet', 'ListBullet2'),
          styled('step', 'Steps'),
          styled('sub-step by its style level', 'Step2'),
          styled('sub-step by its own level', 'Steps', 1),
        ].join(''),
      });
      expect(blocks(result).map(listOf)).toEqual([
        {
          type: 'bulletList',
          start: undefined,
          items: [
            {
              text: 'bullet',
              nested: [
                {
                  type: 'bulletList',
                  start: undefined,
                  items: [{ text: 'second-level bullet', nested: [] }],
                },
              ],
            },
          ],
        },
        {
          type: 'orderedList',
          start: undefined,
          items: [
            {
              text: 'step',
              nested: [
                {
                  type: 'orderedList',
                  start: undefined,
                  items: [{ text: 'sub-step by its style level', nested: [] }],
                },
                {
                  type: 'orderedList',
                  start: undefined,
                  items: [{ text: 'sub-step by its own level', nested: [] }],
                },
              ],
            },
          ],
        },
      ]);
    });
  });
});

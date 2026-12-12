// @vitest-environment node
// Shapes of Word markup that other word processors and hand-made files write, and that the reader
// must take in without failing the editor: each document read is read back by the editor.
import { unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  A4,
  buildDocx,
  type DocxFixture,
  paragraph,
  run,
} from '../../../test/fixtures/docx/build-docx-fixture.js';
import type { StoredNode } from '../../model/format/document-format.js';
import { readDocumentFile } from '../../model/format/document-format-convert.js';
import { createDocumentSchema } from '../../model/schema/document-schema.js';
import { isString } from '../../utils/value-guards.js';
import { type DocxRead, type DocxReadOptions, readDocx } from './read-docx.js';

type Read = Extract<DocxRead, { ok: true }>;

const schema = createDocumentSchema();

// The body read, checked to read in the editor with no problem (DOCE-IMPORT-2.9).
async function read(body: string | DocxFixture, options: DocxReadOptions = {}): Promise<Read> {
  const result = await readDocx(buildDocx(isString(body) ? { body } : body), options);
  if (!result.ok) throw new Error(result.error.message);
  expect(readDocumentFile(result.value.file, schema).problems).toEqual([]);
  return result;
}

const blocks = (result: Read) => result.value.file.sections[0]?.content ?? [];
const warnings = (result: Read) =>
  result.value.warnings.map(({ code, detail, count }) => ({ code, detail, count }));
const para = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

const hidden = (inner: string) => `<w:r><w:rPr><w:vanish/></w:rPr>${inner}</w:r>`;

const level = (ilvl: number, format: string, style = '') =>
  `<w:lvl w:ilvl="${String(ilvl)}"><w:start w:val="1"/><w:numFmt w:val="${format}"/>${style ? `<w:pStyle w:val="${style}"/>` : ''}</w:lvl>`;

const deletedRun = (text: string) =>
  `<w:del w:id="8" w:author="Ann"><w:r><w:delText>${text}</w:delText></w:r></w:del>`;

const alternative = (choice: string, fallback: string) =>
  `<mc:AlternateContent><mc:Choice Requires="w14">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;

// A picture drawn at a size in inches, related as `rId<id>`.
const picture = (id: string, inches: readonly [number, number]) =>
  `<w:r><w:drawing><wp:inline><wp:extent cx="${String(inches[0] * 914_400)}" cy="${String(inches[1] * 914_400)}"/><wp:docPr id="1" name="p"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rId${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

const sym = (font: string, code: string) => `<w:r><w:sym w:font="${font}" w:char="${code}"/></w:r>`;

const item = (text: string, numId: string, ilvl = 0) =>
  paragraph(
    run(text),
    `<w:numPr><w:ilvl w:val="${String(ilvl)}"/><w:numId w:val="${numId}"/></w:numPr>`,
  );
const cell = (text: string) => `<w:tc>${paragraph(run(text))}</w:tc>`;

const row = (text: string, change = '') =>
  `<w:tr>${change ? `<w:trPr>${change}</w:trPr>` : ''}<w:tc>${paragraph(run(text))}</w:tc></w:tr>`;

const styled = (text: string, style: string, ilvl?: number) =>
  paragraph(
    run(text),
    `<w:pStyle w:val="${style}"/>${ilvl === undefined ? '' : `<w:numPr><w:ilvl w:val="${String(ilvl)}"/></w:numPr>`}`,
  );

const styleDefinition = (id: string, name: string, type = 'paragraph', extra = '') =>
  `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${name}"/>${extra}</w:style>`;

const sizedSection = (width: number, header = '') =>
  `<w:sectPr>${header}<w:pgSz w:w="${String(width * 15)}" w:h="20000"/><w:pgMar w:left="0" w:right="0"/></w:sectPr>`;

describe('shapes of Word markup the reader takes in', () => {
  it('DOCE-IMPORT-2.9 keeps body page breaks and both sides of breaks in table cells', async () => {
    const split = paragraph(run('Left') + '<w:r><w:br w:type="page"/></w:r>' + run('Right'));
    const row = (properties = '') => `<w:tr>${properties}<w:tc>${split}</w:tc></w:tr>`;
    const result = await read(
      `<w:tbl>${row('<w:trPr><w:tblHeader/></w:trPr>')}${row()}</w:tbl>${split}`,
    );
    const [table, ...body] = blocks(result);
    expect(body).toEqual([para('Left'), { type: 'pageBreak' }, para('Right')]);
    expect(table?.content?.slice(1).map((tr) => tr.content?.[0]?.content)).toEqual([
      [para('Left'), para('Right')],
      [para('Left'), para('Right')],
    ]);
    expect(warnings(result)).toContainEqual({
      code: 'content-left-out',
      detail: 'misplaced pageBreak',
      count: 2,
    });
  });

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

    it('DOCE-IMPORT-2.7 kept: a mark between paragraphs of text is a suggested break, what cannot be a suggestion is applied with a warning, row changes are suggestions', async () => {
      const result = await read(body, {
        review: 'keep',
        newId: (() => {
          let next = 0;
          return () => `s${String((next += 1))}`;
        })(),
      });
      const [joined, gone, bold, stays, table] = blocks(result);
      expect(joined).toEqual(para('Joined to the next.'));
      // A deleted mark between two paragraphs of text is a suggested break (DOCE-SUGGESTIONS-1.4).
      expect(gone).toEqual({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Gone entirely.',
            marks: [{ type: 'deletion', attrs: { id: 's1', author: 'Ann' } }],
          },
        ],
      });
      expect(bold).toEqual({
        type: 'paragraph',
        attrs: { suggestionBreak: { change: 'delete', id: 's2', author: 'Ann' } },
        content: [{ type: 'text', text: 'Bold now.', marks: [{ type: 'bold' }] }],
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
        { code: 'review-change-applied', detail: 'paragraph mark', count: 2 },
        { code: 'review-change-applied', detail: 'formatting', count: 1 },
        { code: 'review-change-applied', detail: 'table row', count: 2 },
        { code: 'table-style-applied', detail: '', count: 1 },
      ]);
    });
  });

  it('DOCE-IMPORT-2.7 DOCE-SUGGESTIONS-1.4 kept: an inserted paragraph mark is a suggested break of the change that inserted text with it', async () => {
    const bo = 'w:id="3" w:author="Bo"';
    const result = await read(
      [
        `<w:p><w:pPr><w:rPr><w:ins ${bo}/></w:rPr></w:pPr>${run('First')}<w:ins ${bo}>${run(' added')}</w:ins></w:p>`,
        paragraph(run('Second')),
      ].join(''),
      { review: 'keep', newId: () => 's1' },
    );
    expect(blocks(result)).toEqual([
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'First' },
          {
            type: 'text',
            text: ' added',
            marks: [{ type: 'insertion', attrs: { id: 's1', author: 'Bo' } }],
          },
        ],
      },
      {
        type: 'paragraph',
        attrs: { suggestionBreak: { change: 'insert', id: 's1', author: 'Bo' } },
        content: [{ type: 'text', text: 'Second' }],
      },
    ]);
    expect(warnings(result)).toEqual([]);
  });

  describe('lists', () => {
    it('DOCE-IMPORT-2.3 DOCE-IMPORT-2.9 warns when a resumed list exceeds the stored range', async () => {
      const result = await read({
        numbering: [
          '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="999999"/><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>',
          '<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>',
        ].join(''),
        body: item('First', '1') + paragraph(run('Between')) + item('Next', '1'),
      });
      const [first, , next] = blocks(result);
      expect(first?.attrs?.start).toBe(999_999);
      expect(next).toEqual({
        type: 'orderedList',
        content: [{ type: 'listItem', content: [para('Next')] }],
      });
      expect(warnings(result)).toEqual([
        { code: 'content-left-out', detail: 'list start 1000000', count: 1 },
      ]);
    });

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

  describe('text as Word shows it', () => {
    it('DOCE-IMPORT-2.2 leaves out hidden text with a warning, reading a field through it', async () => {
      const result = await read(
        paragraph(
          [
            run('Shown '),
            hidden('<w:t>secret</w:t>'),
            hidden('<w:fldChar w:fldCharType="begin"/>'),
            '<w:r><w:instrText> PAGE </w:instrText></w:r>',
            '<w:r><w:fldChar w:fldCharType="separate"/></w:r>',
            run('3'),
            '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
          ].join(''),
        ),
      );
      expect(blocks(result)[0]?.content).toEqual([
        { type: 'text', text: 'Shown ' },
        { type: 'variable', attrs: { key: 'page.current' } },
      ]);
      expect(warnings(result)).toEqual([
        { code: 'content-left-out', detail: 'hidden text', count: 1 },
      ]);
    });

    it('DOCE-IMPORT-2.2 shows all-capital text upper-case and warns for what the template sets', async () => {
      const result = await read(
        [
          paragraph(run('Loud words', '<w:caps/>')),
          paragraph(run('Quiet', '<w:smallCaps/><w:sz w:val="40"/>')),
          paragraph(run('Centred'), '<w:jc w:val="center"/>'),
          paragraph(run('Left'), '<w:jc w:val="left"/><w:ind w:left="0"/>'),
          paragraph(run('Indented'), '<w:ind w:left="720" w:hanging="360"/>'),
        ].join(''),
      );
      expect(blocks(result).slice(0, 2)).toEqual([para('LOUD WORDS'), para('Quiet')]);
      expect(warnings(result)).toEqual([
        { code: 'formatting-left-out', detail: 'size', count: 1 },
        { code: 'formatting-left-out', detail: 'small capitals', count: 1 },
        { code: 'formatting-left-out', detail: 'alignment', count: 1 },
        { code: 'formatting-left-out', detail: 'indentation', count: 1 },
      ]);
    });

    it('DOCE-IMPORT-2.2 reads symbol-font characters as the characters they show', async () => {
      const result = await read(
        paragraph(
          [
            sym('Symbol', 'F061'),
            sym('Symbol', '00B3'),
            sym('Wingdings', 'F0FC'),
            sym('Wingdings', 'F0A7'),
            sym('Wingdings', 'F021'),
            sym('Arial', 'F041'),
            sym('Arial', '2192'),
            run('abg', '<w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/>'),
          ].join(''),
        ),
      );
      expect(blocks(result)[0]).toEqual(para('α≥✔▪A→αβγ'));
      expect(warnings(result)).toEqual([
        { code: 'content-left-out', detail: 'wingdings character F021', count: 1 },
      ]);
    });

    it('DOCE-IMPORT-2.2 reads a heading that shows nothing as an empty paragraph', async () => {
      const styles =
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>';
      const result = await read({
        styles,
        body: [
          paragraph('', '<w:pStyle w:val="Heading1"/>'),
          paragraph(run('   '), '<w:pStyle w:val="Heading1"/>'),
          paragraph(run('Real heading'), '<w:pStyle w:val="Heading1"/>'),
          paragraph('', '<w:outlineLvl w:val="0"/>'),
        ].join(''),
      });
      expect(blocks(result)).toEqual([
        { type: 'paragraph' },
        para('   '),
        { type: 'heading', content: [{ type: 'text', text: 'Real heading' }] },
        { type: 'paragraph' },
      ]);
    });
  });

  describe('links, breaks and pictures', () => {
    const media = { 'plot.png': new Uint8Array([137, 80, 78, 71]) };

    it('DOCE-IMPORT-2.2 points a link to a bookmark at the block it marks, and drops one nothing marks', async () => {
      const result = await read(
        [
          paragraph(
            `<w:hyperlink w:anchor="_Ref1">${run('see below')}</w:hyperlink>${run(' and ')}<w:hyperlink w:anchor="gone">${run('nowhere')}</w:hyperlink>`,
          ),
          paragraph(
            `<w:bookmarkStart w:id="4" w:name="_Ref1"/>${run('Target')}<w:bookmarkEnd w:id="4"/>`,
          ),
        ].join(''),
        { newId: () => 'a1b2c3d4' },
      );
      expect(blocks(result)).toEqual([
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'see below',
              marks: [{ type: 'link', attrs: { href: '#a1b2c3d4' } }],
            },
            { type: 'text', text: ' and nowhere' },
          ],
        },
        {
          type: 'paragraph',
          attrs: { id: 'a1b2c3d4' },
          content: [{ type: 'text', text: 'Target' }],
        },
      ]);
      expect(warnings(result)).toEqual([
        { code: 'content-left-out', detail: 'bookmark link', count: 1 },
      ]);
    });

    it('DOCE-IMPORT-2.2 reads a column break as a line break', async () => {
      const result = await read(
        paragraph(`${run('left')}<w:r><w:br w:type="column"/></w:r>${run('right')}`),
      );
      expect(blocks(result)).toEqual([
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'left' },
            { type: 'lineBreak' },
            { type: 'text', text: 'right' },
          ],
        },
      ]);
    });

    it('DOCE-IMPORT-2.8 warns for a picture whose bytes the file lacks, and drops the paragraph it emptied', async () => {
      const result = await read({
        media,
        body: [
          paragraph(run('Before')),
          paragraph(picture('lost', [1, 1])),
          paragraph(run('After')),
        ].join(''),
      });
      expect(blocks(result)).toEqual([para('Before'), para('After')]);
      expect(warnings(result)).toEqual([
        { code: 'image-left-out', detail: 'missing picture', count: 1 },
      ]);
    });

    it('DOCE-IMPORT-2.5 DOCE-IMPORT-2.8 fits inherited pictures to each page from their original size', async () => {
      const reference = '<w:headerReference w:type="default" r:id="rIdheader1"/>';
      const image = picture('plot', [10, 5]);
      const parts = unzipSync(
        buildDocx({
          media,
          body:
            paragraph('', sizedSection(800, reference)) +
            paragraph('', sizedSection(400)) +
            sizedSection(1200),
          regions: { header1: paragraph(image) + paragraph(run('Key ') + image) },
        }),
      );
      parts['word/_rels/header1.xml.rels'] = new TextEncoder().encode(
        '<Relationships><Relationship Id="rIdplot" Type="image" Target="media/plot.png"/></Relationships>',
      );
      const result = await readDocx(zipSync(parts));
      if (!result.ok) throw new Error(result.error.message);
      expect(result.value.file.sections.map((section) => section.header?.content)).toMatchObject(
        [800, 400, 960].map((width) => {
          const attrs = { width, height: width / 2 };
          return [
            { type: 'figure', attrs },
            { content: [{ text: 'Key ' }, { type: 'image', attrs }] },
          ];
        }),
      );
      expect(warnings(result)).toContainEqual({
        code: 'formatting-left-out',
        detail: 'picture size',
        count: 4,
      });
    });

    it('DOCE-IMPORT-2.8 makes a picture wider than its page as wide as the page leaves it', async () => {
      const wide = picture('plot', [20, 10]);
      const fitted = (result: Read) =>
        blocks(result).map(({ type, attrs }) => [type, attrs?.width, attrs?.height]);
      // An A4 page with margins of 0.79 in leaves 642 px; a section with no page, 6.5 in.
      const a4 = await read({
        media,
        body: paragraph(wide) + paragraph(picture('plot', [2, 1])) + A4,
      });
      expect(fitted(a4)).toEqual([
        ['figure', 642, 321],
        ['figure', 192, 96],
      ]);
      expect(warnings(a4)).toContainEqual({
        code: 'formatting-left-out',
        detail: 'picture size',
        count: 1,
      });
      const unset = await read({ media, body: paragraph(run('Inline ') + wide) });
      expect(blocks(unset)[0]?.content?.[1]?.attrs).toMatchObject({ width: 624, height: 312 });
    });
  });

  describe('files from other word processors', () => {
    it('DOCE-IMPORT-2.2 reads raised and lowered text in a size of its own as superscript and subscript', async () => {
      const result = await read(
        paragraph(
          [
            run('x'),
            run('2', '<w:position w:val="8"/><w:sz w:val="19"/>'),
            run('H'),
            run('2', '<w:position w:val="-2"/><w:sz w:val="19"/>'),
            run('O'),
            run(' lifted', '<w:position w:val="6"/>'),
          ].join(''),
        ),
      );
      expect(blocks(result)[0]?.content).toEqual([
        { type: 'text', text: 'x' },
        { type: 'text', text: '2', marks: [{ type: 'superscript' }] },
        { type: 'text', text: 'H' },
        { type: 'text', text: '2', marks: [{ type: 'subscript' }] },
        { type: 'text', text: 'O lifted' },
      ]);
      expect(warnings(result)).toEqual([
        { code: 'formatting-left-out', detail: 'position', count: 1 },
      ]);
    });

    it('DOCE-IMPORT-2.2 reads code set through a character style in a monospace font', async () => {
      const result = await read({
        styles:
          styleDefinition(
            'SourceText',
            'Source Text',
            'character',
            '<w:rPr><w:rFonts w:ascii="Liberation Mono"/></w:rPr>',
          ) +
          styleDefinition(
            'LocalCode',
            'Local code',
            'character',
            '<w:basedOn w:val="SourceText"/>',
          ) +
          styleDefinition(
            'Fancy',
            'Fancy',
            'character',
            '<w:rPr><w:rFonts w:ascii="Monotype Corsiva"/></w:rPr>',
          ),
        body: paragraph(
          [
            run('a', '<w:rStyle w:val="SourceText"/>'),
            run('b', '<w:rStyle w:val="LocalCode"/>'),
            run('c', '<w:rStyle w:val="Fancy"/>'),
            run('d', '<w:rFonts w:ascii="DejaVu Sans Mono"/>'),
          ].join(''),
        ),
      });
      expect(blocks(result)[0]?.content).toEqual([
        { type: 'text', text: 'ab', marks: [{ type: 'code' }] },
        { type: 'text', text: 'c' },
        { type: 'text', text: 'd', marks: [{ type: 'code' }] },
      ]);
    });

    it('DOCE-IMPORT-2.2 reads the quote, code, rule and text styles other word processors name', async () => {
      const result = await read({
        styles: [
          styleDefinition('Quotations', 'Quotations'),
          styleDefinition('BlockQuotation', 'Block Quotation'),
          styleDefinition('PreformattedText', 'Preformatted Text'),
          styleDefinition('HorizontalLine', 'Horizontal Line'),
          styleDefinition('TextBody', 'Text Body'),
          styleDefinition('Contents1', 'Contents 1'),
        ].join(''),
        body: [
          paragraph(run('Quoted'), '<w:pStyle w:val="Quotations"/>'),
          paragraph(run('More'), '<w:pStyle w:val="BlockQuotation"/>'),
          paragraph(run('let x = 1;'), '<w:pStyle w:val="PreformattedText"/>'),
          paragraph(run('  x += 1;'), '<w:pStyle w:val="PreformattedText"/>'),
          paragraph('', '<w:pStyle w:val="HorizontalLine"/>'),
          paragraph(run('Body'), '<w:pStyle w:val="TextBody"/>'),
          paragraph(run('Entry 1'), '<w:pStyle w:val="Contents1"/>'),
        ].join(''),
      });
      expect(blocks(result).map(({ type }) => type)).toEqual([
        'blockquote',
        'codeBlock',
        'rule',
        'paragraph',
      ]);
      expect(blocks(result)[0]?.content).toEqual([para('Quoted'), para('More')]);
      // Each line of preformatted text is a paragraph of its own, read as one code block.
      expect(blocks(result)[1]?.content).toEqual([{ type: 'text', text: 'let x = 1;\n  x += 1;' }]);
      expect(warnings(result).filter(({ code }) => code === 'style-left-out')).toEqual([]);
    });

    it('DOCE-IMPORT-2.2 keeps the level of a paragraph style based on a paragraph level', async () => {
      const result = await read({
        styles:
          styleDefinition('ParagraphLevel2', 'Paragraph Level 2') +
          styleDefinition(
            'Scoped2',
            'Scoped level 2',
            'paragraph',
            '<w:basedOn w:val="ParagraphLevel2"/>',
          ),
        body: paragraph(run('Deeper'), '<w:pStyle w:val="Scoped2"/>'),
      });
      expect(blocks(result)).toEqual([
        { type: 'paragraph', attrs: { level: 2 }, content: [{ type: 'text', text: 'Deeper' }] },
      ]);
      expect(warnings(result)).toEqual([]);
    });

    it('DOCE-IMPORT-2.2 drops the edge white space of text Word does not preserve', async () => {
      const result = await read(
        paragraph(
          '<w:r><w:t>  trimmed  </w:t></w:r><w:r><w:t xml:space="preserve"> kept </w:t></w:r>',
        ),
      );
      expect(blocks(result)).toEqual([para('trimmed kept ')]);
    });
  });
});

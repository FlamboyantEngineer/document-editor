// @vitest-environment node
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type Command, EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import {
  buildDocx,
  paragraph,
  run,
  style,
} from '../../../test/fixtures/docx/build-docx-fixture.js';
import {
  COMMENTS,
  IMAGE_SIZES,
  IMAGES,
  NOTES,
  NUMBERING,
  SECTIONS,
  STYLES,
  TABLES,
  WRITER_SHAPES,
} from '../../../test/fixtures/docx/fixtures.js';
import { decideStoredSuggestions } from '../../document/stored-suggestions.js';
import {
  acceptAllSuggestions,
  listSuggestions,
  rejectAllSuggestions,
  rejectSuggestion,
} from '../../engine/suggestion-decisions.js';
import type { DocumentFile, StoredNode } from '../../model/format/document-format.js';
import { readDocumentFile } from '../../model/format/document-format-convert.js';
import { writeZip } from '../../model/format/zip.js';
import { storedBodyOf, storedCaption } from '../../model/schema/caption-content.js';
import { createDocumentSchema } from '../../model/schema/document-schema.js';
import { composeDocumentFile } from '../../model/templates/template-sections.js';
import { getImportWarningGroup } from '../import-warnings.js';
import { type DocxRead, readDocx } from './read-docx.js';

const warning = (code: string, detail: string, count: number) => ({
  code,
  detail,
  count,
  group: getImportWarningGroup(code),
});

type Read = Extract<DocxRead, { ok: true }>;

async function read(
  fixture: Parameters<typeof buildDocx>[0],
  options?: Parameters<typeof readDocx>[1],
) {
  const result = await readDocx(buildDocx(fixture), options);
  if (!result.ok) throw new Error(result.error.message);
  return result;
}

const blocks = (result: Read, section = 0) => result.value.file.sections[section]?.content ?? [];
const text = (value: string, ...marks: string[]): StoredNode => {
  const node: StoredNode = { type: 'text', text: value };
  if (marks.length) node.marks = marks.map((type) => ({ type }));
  return node;
};
const para = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });

const change = (value: string, type: string, id: string): StoredNode => ({
  type: 'text',
  text: value,
  marks: [{ type, attrs: { id, author: 'Ada' } }],
});

const custom = (outline: string) =>
  paragraph(run(`Level ${outline}`), `${style('Custom_lead')}<w:outlineLvl w:val="${outline}"/>`);

const link = (value: string, href: string): StoredNode => ({
  type: 'text',
  text: value,
  marks: [{ type: 'link', attrs: { href } }],
});

const field = (instruction: string, shown: string) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${instruction}</w:instrText></w:r>` +
  `<w:r><w:fldChar w:fldCharType="separate"/></w:r>${run(shown)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;

const tc = (merge: string, value: string) =>
  `<w:tc><w:tcPr>${merge}</w:tcPr>${paragraph(run(value))}</w:tc>`;
const cell = (span: string) =>
  `<w:tc><w:tcPr><w:gridSpan w:val="${span}"/></w:tcPr>${paragraph(run('x'))}</w:tc>`;

const ids = (result: Read) => result.value.comments.map((thread) => thread.id);

const gridTable = (grid: string, span: string) =>
  `<w:tbl><w:tblGrid>${grid}</w:tblGrid><w:tr>${cell(span)}</w:tr></w:tbl>`;

function decided(doc: ProseMirrorNode, command: Command): string {
  let state = EditorState.create({ doc });
  command(state, (tr) => (state = state.apply(tr)));
  return state.doc.textContent;
}

describe('reading word processing documents', () => {
  it('DOCE-IMPORT-2.1 reads deflated and stored archives in Node without DOM globals', async () => {
    expect('document' in globalThis).toBe(false);
    const deflated = await read({ body: paragraph(run('Hello')) });
    const stored = await read({ body: paragraph(run('Hello')), stored: true });
    expect(blocks(deflated)).toEqual([para(text('Hello'))]);
    expect(stored.value.file).toEqual(deflated.value.file);
    expect(deflated.value.pages).toEqual([null]);
  });

  it('DOCE-IMPORT-2.1 fails without throwing for files it cannot read', async () => {
    await expect(readDocx(new TextEncoder().encode('plain text'))).resolves.toMatchObject({
      ok: false,
      error: { kind: 'unreadable' },
    });
    const noDocument = writeZip([{ path: 'readme.txt', data: 'nothing' }]);
    await expect(readDocx(noDocument)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'unreadable' },
    });
    const big = buildDocx({ body: paragraph(run('x'.repeat(5000))) });
    await expect(readDocx(big, { limits: { fileBytes: 1000 } })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'too-large' },
    });
    await expect(readDocx(big, { limits: { files: 2 } })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'too-large' },
    });
  });

  it('DOCE-IMPORT-2.1 limits the bytes all the files read inflate to together', async () => {
    // Four compressed images fit the per-file budget but exceed the aggregate budget together.
    const media = Object.fromEntries(
      Array.from({ length: 4 }, (_, index) => [
        `zeros${String(index)}.png`,
        new Uint8Array(16_384),
      ]),
    );
    const bytes = buildDocx({ body: paragraph(run('Images')), media });
    expect(bytes.length).toBeLessThan(16_384);
    const limits = { fileBytes: 20_000, totalBytes: 50_000 };
    await expect(readDocx(bytes, { limits })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'too-large' },
    });
    await expect(
      readDocx(bytes, { limits: { ...limits, totalBytes: 80_000 } }),
    ).resolves.toMatchObject({ ok: true });
    const stored = buildDocx({ body: paragraph(run('Images')), media, stored: true });
    await expect(readDocx(stored, { limits })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'too-large' },
    });
  });

  it('DOCE-IMPORT-2.1 gives damaged deflate data as a damaged file', async () => {
    const bytes = buildDocx({
      body: paragraph(run('A paragraph long enough to deflate.'.repeat(20))),
    });
    const name = new TextEncoder().encode('word/document.xml');
    // The document part's local header, then its name, then its deflated data.
    let at = 0;
    while (!(
      bytes[at] === 0x50 &&
      bytes[at + 1] === 0x4b &&
      bytes[at + 2] === 3 &&
      bytes[at + 3] === 4 &&
      name.every((byte, index) => bytes[at + 30 + index] === byte)
    ))
      at += 1;
    const start = at + 30 + name.length;
    const damaged = bytes.slice();
    for (let index = start + 4; index < start + 24; index += 1) damaged[index] = 0xff;
    await expect(readDocx(damaged)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'damaged' },
    });
  });

  it('DOCE-IMPORT-2.2 reads field boundaries between children of the same run', async () => {
    const result = await read({
      body: paragraph(
        '<w:r><w:fldChar w:fldCharType="begin"/><w:instrText>HYPERLINK "https://example.com"</w:instrText>' +
          '<w:fldChar w:fldCharType="separate"/><w:t>Site</w:t><w:fldChar w:fldCharType="end"/><w:t xml:space="preserve"> here</w:t></w:r>',
      ),
    });
    expect(blocks(result)).toEqual([
      para(
        {
          type: 'text',
          text: 'Site',
          marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
        },
        text(' here'),
      ),
    ]);
    expect(result.value.warnings).toEqual([]);
  });

  it('DOCE-IMPORT-2.2 reads a native hyperlink bookmark and gives a specified relationship precedence', async () => {
    const result = await read(
      {
        body:
          paragraph(
            `<w:hyperlink w:anchor="section1">${run('Here')}</w:hyperlink>` +
              `<w:hyperlink r:id="other" w:anchor="section2">${run('There')}</w:hyperlink>`,
          ) +
          paragraph(
            `<w:bookmarkStart w:id="1" w:name="section1"/>${run('Target')}<w:bookmarkEnd w:id="1"/>`,
          ),
        links: { other: 'https://example.test/other' },
      },
      { newId: () => 'b00k0001' },
    );
    expect(blocks(result)).toEqual([
      para(
        { type: 'text', text: 'Here', marks: [{ type: 'link', attrs: { href: '#b00k0001' } }] },
        {
          type: 'text',
          text: 'There',
          marks: [{ type: 'link', attrs: { href: 'https://example.test/other' } }],
        },
      ),
      { type: 'paragraph', attrs: { id: 'b00k0001' }, content: [text('Target')] },
    ]);
  });

  it('DOCE-IMPORT-2.2 honors direct formatting that turns off a character style on a run', async () => {
    const result = await read({
      body: paragraph(
        run('plain', '<w:rStyle w:val="Strong"/><w:b w:val="false"/>') +
          run('italic', '<w:rStyle w:val="Emphasis"/>') +
          run('plain again', '<w:rStyle w:val="Emphasis"/><w:i w:val="0"/>'),
      ),
    });
    expect(blocks(result)).toEqual([
      para(text('plain'), text('italic', 'italic'), text('plain again')),
    ]);
  });

  it('DOCE-IMPORT-2.2 reads a link written as a field, warning only about an unsafe address', async () => {
    const result = await read({
      body: [
        paragraph(`${run('See ')}${field(' HYPERLINK "https://example.com" ', 'the site')}`),
        paragraph(field(String.raw` HYPERLINK \l "intro" `, 'the start')),
        paragraph(
          `<w:fldSimple w:instr=" HYPERLINK https://example.org/a ">${run('simple')}</w:fldSimple>`,
        ),
        paragraph(field(' HYPERLINK "javascript:alert(1)" ', 'unsafe')),
      ].join(''),
    });
    expect(blocks(result)).toEqual([
      para(text('See '), link('the site', 'https://example.com')),
      para(text('the start')),
      para(link('simple', 'https://example.org/a')),
      para(text('unsafe')),
    ]);
    // The start holds no bookmark named intro, so its link has nothing to answer it.
    expect(result.value.warnings).toEqual([
      warning('content-left-out', 'unsafe link', 1),
      warning('field-as-text', 'HYPERLINK', 1),
      warning('content-left-out', 'bookmark link', 1),
    ]);
  });

  it('DOCE-IMPORT-2.2 leaves out a link to an unsafe address', async () => {
    const result = await read({
      body: paragraph(`<w:hyperlink r:id="rIdBad">${run('bad')}</w:hyperlink>`),
      links: { rIdBad: 'javascript:alert(1)' },
    });
    expect(blocks(result)).toEqual([para(text('bad'))]);
    expect(result.value.warnings).toEqual([warning('content-left-out', 'unsafe link', 1)]);
  });

  it('DOCE-IMPORT-2.2 reads headings, the title, levels, custom styles, quotes and code', async () => {
    const result = await read(STYLES, { template: { styles: { custom: { lead: {} } } } });
    expect(blocks(result).slice(0, 11)).toEqual([
      { type: 'heading', attrs: { title: true }, content: [text('Garden notes')] },
      { type: 'heading', content: [text('Beds')] },
      { type: 'heading', attrs: { level: 2 }, content: [text('North bed')] },
      { type: 'heading', attrs: { level: 3 }, content: [text('Soil')] },
      { type: 'paragraph', attrs: { level: 3 }, content: [text('A third-level paragraph.')] },
      { type: 'paragraph', attrs: { style: 'lead' }, content: [text('A lead paragraph.')] },
      { type: 'heading', attrs: { level: 2, style: 'lead' }, content: [text('A custom heading.')] },
      para(text('An aside.')),
      para(text('A fancy paragraph.')),
      { type: 'blockquote', content: [para(text('Quoted once.')), para(text('Quoted twice.'))] },
      { type: 'codeBlock', content: [text('let rows = 4;\nplant(rows);')] },
    ]);
    expect(result.value.warnings).toEqual(
      expect.arrayContaining([
        warning('style-left-out', 'aside', 1),
        warning('style-left-out', 'Fancy', 1),
      ]),
    );
  });

  it('DOCE-IMPORT-2.2 reads run formats, links, page breaks, page fields and variables', async () => {
    const result = await read(STYLES);
    const [formats, before, pageBreak, after, fields, math] = blocks(result).slice(11);
    expect(formats?.content).toEqual([
      text('bold', 'bold'),
      text(' italic', 'italic'),
      text(' under', 'underline'),
      text(' struck', 'strike'),
      text('2', 'superscript'),
      text(' code', 'code'),
      text(' red plain'),
      {
        type: 'text',
        text: 'the beds',
        marks: [{ type: 'link', attrs: { href: 'https://example.test/beds' } }],
      },
    ]);
    expect([before, pageBreak, after]).toEqual([
      para(text('Before the break.')),
      { type: 'pageBreak' },
      para(text('After it.')),
    ]);
    expect(fields?.content).toEqual([
      text('Page '),
      { type: 'variable', attrs: { key: 'page.current' } },
      text(' on 1 May for '),
      { type: 'variable', attrs: { key: 'station.name' } },
    ]);
    expect(math).toEqual({ type: 'mathBlock', attrs: { source: 'x=2' } });
    expect(result.value.warnings).toEqual(
      expect.arrayContaining([
        warning('formatting-left-out', 'color', 1),
        warning('field-as-text', 'DATE', 1),
      ]),
    );
    // The equation is read as LaTeX (DOCE-IMPORT-2.2), so none is kept as text.
    expect(result.value.warnings.map(({ code }) => code)).not.toContain('equation-as-text');
  });

  it('DOCE-IMPORT-2.3 reads lists, nesting, start numbers and numbered paragraphs', async () => {
    const [heading, bullets, numbers, numbered] = blocks(await read(NUMBERING));
    const item = (value: string, ...nested: StoredNode[]): StoredNode => ({
      type: 'listItem',
      content: [para(text(value)), ...nested],
    });
    expect(heading).toEqual({ type: 'heading', content: [text('Tools')] });
    expect(bullets).toEqual({
      type: 'bulletList',
      content: [item('Spade', { type: 'bulletList', content: [item('Blade')] }), item('Fork')],
    });
    expect(numbers).toEqual({
      type: 'orderedList',
      attrs: { start: 3 },
      content: [
        item('Third'),
        item('Fourth', { type: 'orderedList', content: [item('Nested letter')] }),
      ],
    });
    expect(numbered).toEqual({
      type: 'paragraph',
      attrs: { level: 2 },
      content: [text('A numbered paragraph.')],
    });
  });

  it('DOCE-IMPORT-2.4 reads tables with widths, spans, header rows, shading and a caption', async () => {
    const [table] = blocks(await read(TABLES));
    expect(table?.attrs).toEqual({});
    const [caption, head, first, second] = table?.content ?? [];
    expect(caption).toEqual(storedCaption('Rainfall'));
    expect(head?.content?.map((cell) => [cell.type, cell.attrs])).toEqual([
      ['tableHeader', { colwidth: [100] }],
      ['tableHeader', { colspan: 2, colwidth: [200, 100] }],
    ]);
    expect(first?.content?.map((cell) => cell.attrs)).toEqual([
      { colwidth: [100], verticalAlign: 'bottom', rowspan: 2 },
      { colwidth: [200] },
      { colwidth: [100], background: '#ffee00' },
    ]);
    expect(second?.content).toHaveLength(2);
    expect(second?.content?.[1]?.content?.[0]?.type).toBe('table');
  });

  it('DOCE-IMPORT-2.2 reads only outline levels 0 to 5 as heading levels, and symbols with a character', async () => {
    const result = await read({
      body: [
        custom('1'),
        custom('9'),
        custom('x'),
        paragraph(`${run('a')}<w:r><w:sym w:font="Symbol" w:char="FFFFFFFF"/></w:r>`),
        paragraph(`<w:r><w:sym w:font="Symbol" w:char="F0B7"/></w:r>`),
      ].join(''),
    });
    expect(blocks(result)).toEqual([
      { type: 'heading', attrs: { level: 2, style: 'lead' }, content: [text('Level 1')] },
      { type: 'paragraph', attrs: { style: 'lead' }, content: [text('Level 9')] },
      { type: 'paragraph', attrs: { style: 'lead' }, content: [text('Level x')] },
      para(text('a')),
      // Symbol's bullet at its private-use code is the bullet it shows.
      para(text('•')),
    ]);
  });

  it('DOCE-IMPORT-2.2 finds no style, media type or run child by an object property name', async () => {
    const result = await read({
      styles: '<w:style w:type="paragraph" w:styleId="Odd"><w:name w:val="constructor"/></w:style>',
      body: [
        paragraph(run('a &amp;constructor; b')),
        paragraph(`${run('c')}<w:r><w:constructor/><w:toString/></w:r>`, style('Odd')),
        paragraph(`<w:fldSimple w:instr=" constructor ">${run('field')}</w:fldSimple>`),
      ].join(''),
      media: { 'picture.constructor': new Uint8Array([1, 2, 3]) },
    });
    expect(blocks(result)).toEqual([
      para(text('a &constructor; b')),
      para(text('c')),
      para(text('field')),
    ]);
    expect(result.value.warnings).toEqual([
      warning('image-left-out', 'word/media/picture.constructor', 1),
      warning('style-left-out', 'constructor', 1),
      warning('field-as-text', 'CONSTRUCTOR', 1),
    ]);
  });

  it('DOCE-IMPORT-2.3 starts a list whose start number is unreadable at 1', async () => {
    const result = await read({
      numbering: [
        '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="x"/><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>',
        '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>',
        '<w:num w:numId="2"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="y"/></w:lvlOverride></w:num>',
      ].join(''),
      body: ['1', '2']
        .map((id) =>
          paragraph(
            run(`Item ${id}`),
            `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr>`,
          ),
        )
        .join(''),
    });
    expect(blocks(result).map((list) => list.attrs)).toEqual([undefined, undefined]);
  });

  it('DOCE-IMPORT-2.4 leaves out a row with no cell of its own and the span it took', async () => {
    const schema = createDocumentSchema();
    const result = await read({
      body: `<w:tbl><w:tblGrid><w:gridCol w:w="1500"/></w:tblGrid><w:tr>${tc('<w:vMerge w:val="restart"/>', 'top')}</w:tr><w:tr>${tc('<w:vMerge/>', '')}</w:tr><w:tr>${tc('<w:vMerge/>', '')}</w:tr></w:tbl>`,
    });
    const [table] = blocks(result);
    expect(storedBodyOf(table ?? { type: 'table' })).toHaveLength(1);
    expect(storedBodyOf(table ?? { type: 'table' })[0]?.content?.[0]?.attrs).toEqual({
      colwidth: [100],
    });
    expect(() => readDocumentFile(result.value.file, schema)).not.toThrow();
  });

  it('DOCE-IMPORT-2.3 uses the numbering format and start that an instance overrides', async () => {
    const id = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
    const override = '<w:lvl w:ilvl="0"><w:start w:val="4"/><w:numFmt w:val="decimal"/></w:lvl>';
    const fixture = (start: string) => ({
      numbering:
        '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>' +
        '<w:num w:numId="1"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0">' +
        start +
        override +
        '</w:lvlOverride></w:num>',
      body: paragraph(run('First'), id),
    });
    for (const [start, expected] of [
      ['', 4],
      ['<w:startOverride w:val="7"/>', 7],
    ] as const) {
      const [list] = blocks(await read(fixture(start)));
      expect(list).toMatchObject({ type: 'orderedList', attrs: { start: expected } });
    }
  });

  it('DOCE-IMPORT-2.3 starts a new list where the numbering changes', async () => {
    const result = await read({
      numbering: [
        '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>',
        '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>',
        '<w:num w:numId="2"><w:abstractNumId w:val="0"/></w:num>',
      ].join(''),
      body: ['One', 'Two', 'Again one', 'Again two']
        .map((value, index) =>
          paragraph(
            run(value),
            `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${index < 2 ? '1' : '2'}"/></w:numPr>`,
          ),
        )
        .join(''),
    });
    expect(blocks(result).map((list) => [list.type, list.content?.length])).toEqual([
      ['orderedList', 2],
      ['orderedList', 2],
    ]);
  });

  it('DOCE-IMPORT-2.4 keeps a column span within the grid and the editor’s limit', async () => {
    const schema = createDocumentSchema();
    const result = await read({
      body: [
        gridTable('<w:gridCol w:w="1500"/><w:gridCol w:w="1500"/><w:gridCol w:w="1500"/>', '5000'),
        gridTable('', '5000'),
        gridTable('', 'many'),
      ].join(''),
    });
    expect(
      blocks(result).map((each) => storedBodyOf(each)[0]?.content?.[0]?.attrs?.colspan),
    ).toEqual([3, 1000, undefined]);
    expect(() => readDocumentFile(result.value.file, schema)).not.toThrow();
  });

  it('DOCE-IMPORT-2.2 reads a bottom-border paragraph as a rule and leaves out section-only paragraphs', async () => {
    const result = await read(WRITER_SHAPES);
    expect(blocks(result).map((node) => node.type)).toEqual([
      'codeBlock',
      'codeBlock',
      'rule',
      'paragraph',
      'bulletList',
      'paragraph',
      'paragraph',
    ]);
    expect(blocks(result)[3]).toEqual({ type: 'paragraph' });
    expect(blocks(result).slice(5)).toEqual([
      para(text('After the list.')),
      para(text('Not in a list.')),
    ]);
    expect(blocks(result, 1)).toEqual([]);
    expect(blocks(result, 2)).toEqual([para(text('Last section.'))]);
  });

  it('DOCE-IMPORT-2.3 reads a list paragraph after a list item as another paragraph of that item', async () => {
    const list = blocks(await read(WRITER_SHAPES))[4];
    expect(list).toEqual({
      type: 'bulletList',
      content: [
        {
          type: 'listItem',
          content: [
            para(text('Plant')),
            para(text('Water it daily.')),
            {
              type: 'bulletList',
              content: [
                { type: 'listItem', content: [para(text('Prune')), para(text('Only in spring.'))] },
              ],
            },
          ],
        },
      ],
    });
  });

  it('DOCE-IMPORT-2.4 DOCE-IMPORT-2.10 reads a caption before or after a code block as its caption', async () => {
    const [below, above] = blocks(await read(WRITER_SHAPES));
    expect(below).toEqual({
      type: 'codeBlock',
      attrs: {},
      content: [{ type: 'caption', content: [text('Below the code')] }, text('let rain = 1;')],
    });
    expect(above).toEqual({
      type: 'codeBlock',
      attrs: {},
      content: [{ type: 'caption', content: [text('Above the code')] }, text('let sun = 2;')],
    });
  });

  it('DOCE-IMPORT-2.5 reads sections with their names, pages, headers and footers', async () => {
    const result = await read(SECTIONS);
    const [cover, body] = result.value.file.sections;
    const footer = [
      para(text('Page '), { type: 'variable', attrs: { key: 'page.current' } }, text(' of '), {
        type: 'variable',
        attrs: { key: 'page.total' },
      }),
    ];
    expect(cover).toMatchObject({
      name: 'cover',
      header: { content: [para(text('Station log'))] },
      footer: { content: footer },
    });
    expect(body?.name).toBeUndefined();
    expect(body?.footer).toEqual({ content: footer });
    expect(body?.content).toEqual([para(text('Body text.'))]);
    expect(result.value.pages.map((page) => [page?.size, page?.orientation])).toEqual([
      ['A5', 'portrait'],
      ['A4', 'landscape'],
    ]);
    expect(result.value.pages[0]?.margins).toEqual({
      top: '72pt',
      right: '56.7pt',
      bottom: '72pt',
      left: '56.7pt',
    });
  });

  it('DOCE-IMPORT-2.6 reads footnotes and endnotes where they are cited', async () => {
    const [cited] = blocks(await read(NOTES));
    expect(cited?.content).toEqual([
      text('Rain fell'),
      {
        type: 'footnote',
        content: [
          text(' Measured at '),
          text('noon', 'italic'),
          { type: 'lineBreak' },
          text('Second line.'),
        ],
      },
      text(' twice'),
      { type: 'footnote', content: [text('An endnote.')] },
      text('.'),
    ]);
  });

  it('DOCE-IMPORT-2.7 reads comment threads with replies and resolution, and tracked changes', async () => {
    let next = 0;
    const result = await read(COMMENTS, {
      newId: () => (next += 1).toString(16).padStart(8, '0'),
      review: 'keep',
    });
    const [first, second, changes] = blocks(result);
    expect(first?.content?.[1]).toEqual({
      type: 'text',
      text: 'checked',
      marks: [{ type: 'comment', attrs: { thread: 'comment-00000001', state: 'resolved' } }],
    });
    expect(second?.content?.[0]).toEqual({
      type: 'text',
      text: 'open',
      marks: [{ type: 'comment', attrs: { thread: 'comment-00000003' } }],
    });
    expect(changes?.content).toEqual([
      text('Keep '),
      change('new', 'insertion', '00000004'),
      change('old', 'deletion', '00000005'),
      text('.'),
    ]);
    expect(result.value.comments).toEqual([
      {
        id: 'comment-00000001',
        state: 'resolved',
        quote: 'checked',
        suggestion: null,
        author: 'Ada',
        createdAt: '2026-01-02T10:00:00Z',
        entries: [
          {
            id: 'comment-00000001',
            author: 'Ada',
            text: 'Check this.',
            createdAt: '2026-01-02T10:00:00Z',
          },
          {
            id: 'comment-00000002',
            author: 'Ben',
            text: 'Done.',
            createdAt: '2026-01-02T11:00:00Z',
          },
        ],
      },
      expect.objectContaining({ id: 'comment-00000003', state: 'open', quote: 'open' }),
    ]);
  });

  it('DOCE-IMPORT-2.7 preserves a deep reply chain received in reverse order', async () => {
    const ids = Array.from({ length: 55 }, (_, index) => index).reverse();
    const result = await read(
      {
        body: paragraph(
          '<w:commentRangeStart w:id="54"/>' + run('Quoted') + '<w:commentRangeEnd w:id="54"/>',
        ),
        comments: ids
          .map((id) => {
            const date = new Date(Date.UTC(2020, 0, id + 1)).toISOString();
            return `<w:comment w:id="${String(id)}" w:date="${date}"><w:p w14:paraId="p${String(id)}">${run(String(id))}</w:p></w:comment>`;
          })
          .join(''),
        commentsExtended: ids
          .map(
            (id) =>
              `<w15:commentEx w15:paraId="p${String(id)}" ${id ? `w15:paraIdParent="p${String(id - 1)}"` : 'w15:done="true"'}/>`,
          )
          .join(''),
      },
      { review: 'keep' },
    );
    expect(result.value.comments).toHaveLength(1);
    expect(result.value.comments[0]).toMatchObject({ state: 'resolved', quote: 'Quoted' });
    expect(result.value.comments[0]?.entries.map((entry) => entry.text)).toEqual(
      ids.reverse().map(String),
    );
  });

  it('DOCE-IMPORT-2.7 accepting a tracked deletion removes its line breaks and footnote references', async () => {
    const fixture = {
      footnotes: `<w:footnote w:id="1">${paragraph(run('Hidden note'))}</w:footnote>`,
      body: paragraph(
        run('Kept') +
          '<w:del w:id="8" w:author="Ada"><w:r><w:br/><w:footnoteReference w:id="1"/><w:cr/></w:r></w:del>' +
          run(' text'),
      ),
    };
    const { file } = (await read(fixture, { review: 'keep' })).value;
    const accepted = decideStoredSuggestions(file, {
      schema: createDocumentSchema(),
      decision: 'accept',
    });
    expect(accepted.file.sections[0]?.content).toEqual(blocks(await read(fixture)));
    const rejected = decideStoredSuggestions(file, {
      schema: createDocumentSchema(),
      decision: 'reject',
    });
    expect(rejected.file.sections[0]?.content[0]?.content?.map((node) => node.type)).toEqual([
      'text',
      'lineBreak',
      'footnote',
      'lineBreak',
      'text',
    ]);
  });

  it('DOCE-IMPORT-2.7 gives the threads of two documents read different ids', async () => {
    const [first, second] = await Promise.all([
      read(COMMENTS, { review: 'keep' }),
      read(COMMENTS, { review: 'keep' }),
    ]);
    expect(ids(first)).toHaveLength(2);
    expect(ids(first).every((id) => /^comment-[a-f0-9]{8}$/.test(id))).toBe(true);
    expect(ids(first).filter((id) => ids(second).includes(id))).toEqual([]);
  });

  it('DOCE-IMPORT-2.7 DOCE-IMPORT-2.9 keeps changes reviewable when their author is unavailable', async () => {
    const result = await read(
      {
        body: paragraph(
          `<w:ins w:id="1">${run('New')}</w:ins>` +
            '<w:del w:id="2" w:author=" "><w:r><w:delText>Old</w:delText></w:r></w:del>' +
            `<w:ins w:id="3" w:author="${'a'.repeat(257)}">${run(' text')}</w:ins>`,
        ),
      },
      { review: 'keep' },
    );
    const { doc } = readDocumentFile(result.value.file, createDocumentSchema());
    expect(listSuggestions(doc).map(({ author }) => author)).toEqual([
      'Unknown author',
      'Unknown author',
      'Unknown author',
    ]);
    expect(decided(doc, acceptAllSuggestions)).toBe('New text');
    expect(decided(doc, rejectAllSuggestions)).toBe('Old');
    expect(result.value.warnings).toEqual([
      warning('content-left-out', 'tracked change author', 3),
    ]);
  });

  it('DOCE-IMPORT-2.7 gives tracked changes as suggestions with their authors, to accept or reject', async () => {
    const schema = createDocumentSchema();
    const {
      value: { file },
    } = await read(
      {
        body: paragraph(
          `${run('Keep ')}<w:ins w:id="1" w:author="Ann" w:date="2026-01-02T10:00:00Z">${run('new')}</w:ins>` +
            `<w:del w:id="2" w:author="Ben"><w:r><w:delText>old</w:delText></w:r></w:del>` +
            `<w:moveFrom w:id="3" w:author="Ann">${run(' here')}</w:moveFrom>` +
            `<w:moveTo w:id="4" w:author="Ann">${run(' there')}</w:moveTo>`,
        ),
      },
      { review: 'keep' },
    );
    const doc = readDocumentFile(file, schema).doc;
    const suggestions = listSuggestions(doc);
    expect(
      suggestions.map(({ author, inserted, deleted }) => ({ author, inserted, deleted })),
    ).toEqual([
      { author: 'Ann', inserted: 'new', deleted: '' },
      { author: 'Ben', inserted: '', deleted: 'old' },
      { author: 'Ann', inserted: '', deleted: ' here' },
      { author: 'Ann', inserted: ' there', deleted: '' },
    ]);
    expect(new Set(suggestions.map((each) => each.id)).size).toBe(4);
    expect(decided(doc, acceptAllSuggestions)).toBe('Keep new there');
    expect(decided(doc, rejectAllSuggestions)).toBe('Keep old here');
    expect(decided(doc, rejectSuggestion(suggestions[0]?.id ?? ''))).toBe('Keep old here there');
  });

  it('DOCE-IMPORT-2.8 reads images and figures and warns about what it leaves out', async () => {
    const result = await read(IMAGES);
    const [inline, figure] = blocks(result);
    const src = 'data:image/png;base64,iVBORw==';
    expect(inline?.content?.[1]).toEqual({
      type: 'image',
      attrs: { src, alt: 'icon', width: 100, height: 50 },
    });
    expect(figure).toEqual({
      type: 'figure',
      attrs: { src, alt: 'Plot plan', width: 100, height: 50 },
      content: [storedCaption('Plot plan of the beds')],
    });
    expect(result.value.images.map((image) => [image.path, image.mediaType])).toEqual([
      ['word/media/plot.png', 'image/png'],
    ]);
    expect(result.value.warnings).toEqual([
      warning('image-left-out', 'word/media/old.emf', 1),
      warning('image-left-out', 'linked image', 1),
      warning('content-left-out', 'chart', 1),
      warning('caption-numbered', '', 1),
      warning('section-layout-skipped', '', 1),
    ]);
    const hosted = await read(IMAGES, { imageSource: (image) => `asset:${image.path}` });
    expect(blocks(hosted)[1]?.attrs?.src).toBe('asset:word/media/plot.png');
  });

  it('DOCE-IMPORT-2.8 sizes a picture by its extent, a VML style or its bytes, and leaves out one nothing sizes', async () => {
    const result = await read(IMAGE_SIZES);
    expect(
      blocks(result).map((block) => [block.type, block.attrs?.width, block.attrs?.height]),
    ).toEqual([
      ['figure', 30, 20],
      ['figure', 96, 48],
      // A VML side in a unit with no pixel size (a percentage) falls to the image's bytes.
      ['figure', 30, 20],
      // The paragraph that held only the picture left out goes with it.
    ]);
    expect(result.value.warnings).toContainEqual(
      warning('image-left-out', 'word/media/blank.png (no size)', 1),
    );
  });

  it('DOCE-IMPORT-2.9 gives documents that read in the editor and compose into a template', async () => {
    const schema = createDocumentSchema();
    for (const fixture of [STYLES, NUMBERING, SECTIONS, NOTES, COMMENTS, TABLES, IMAGES]) {
      const { file }: { file: DocumentFile } = (await read(fixture)).value;
      expect(() => readDocumentFile(file, schema)).not.toThrow();
      let next = 0;
      const composed = composeDocumentFile(file, {
        template: { formatVersion: 1, id: 'plain' },
        newId: () => (next += 1).toString(16).padStart(8, '0'),
      });
      expect(() => readDocumentFile(composed, schema)).not.toThrow();
    }
  });
});

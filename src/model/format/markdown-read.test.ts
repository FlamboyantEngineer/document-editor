// @vitest-environment node
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { TableMap } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import { findNode } from '../../../test/document-markup.js';
import { readRegressionDocument } from '../../../test/stored-fixtures.js';
import { getImportWarningGroup } from '../../import/import-warnings.js';
import { storedCaption } from '../schema/caption-content.js';
import { createDocumentSchema } from '../schema/document-schema.js';
import type { StoredNode } from './document-format.js';
import { readDocumentFile } from './document-format-convert.js';
import { writeMarkdown } from './markdown.js';
import { type MarkdownReadOptions, readMarkdown } from './markdown-read.js';

const warning = (code: string, detail: string, count: number) => ({
  code,
  detail,
  count,
  group: getImportWarningGroup(code),
});

const documents = join(import.meta.dirname, '../../../test/fixtures/documents');

// Documents whose Markdown the writer cannot give back exactly, and why.
const LOSSY = new Map<string, string>([
  ['inline-images.json', 'the writer leaves inline images out, leaving the spaces around them'],
  ['table-rich-cells.json', "the writer puts a cell's code block and nested table on one line"],
  ['inline-geometry.json', "the writer puts a cell's code block on one line"],
]);

// Spaces at line ends, where the writer leaves the ones around content it does not write.
const trimmed = (markdown: string) => markdown.replaceAll(/ +$/gm, '');

// Images at an address the test's host knows are 320 by 240 pixels.
const SIZES: MarkdownReadOptions = { imageSize: () => ({ width: 320, height: 240 }) };
const blocksOf = (markdown: string) =>
  readMarkdown(markdown, SIZES).file.sections[0]?.content ?? [];
const text = (value: string, ...marks: string[]): StoredNode => {
  const node: StoredNode = { type: 'text', text: value };
  if (marks.length) node.marks = marks.map((type) => ({ type }));
  return node;
};
const paragraph = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });

describe('reading Markdown', () => {
  it('DOCE-IMPORT-4.1 keeps text and code with oversized keys and languages', () => {
    const limit = 'x'.repeat(256);
    const long = limit + 'x';
    const literal = '{{' + long + '}}';
    const { file, warnings } = readMarkdown(
      [
        '**' + literal + '** {{' + limit + '}}',
        '',
        '~~~' + long,
        'let x = 1;',
        '~~~',
        '',
        '~~~' + limit,
        'ok',
        '~~~',
      ].join('\n'),
    );
    expect(readDocumentFile(file, createDocumentSchema()).problems).toEqual([]);
    expect(file.sections[0]?.content).toEqual([
      paragraph(text(literal, 'bold'), text(' '), { type: 'variable', attrs: { key: limit } }),
      { type: 'codeBlock', content: [text('let x = 1;')] },
      { type: 'codeBlock', attrs: { language: limit }, content: [text('ok')] },
    ]);
    expect(warnings).toEqual([
      warning('content-left-out', 'variable key too long', 1),
      warning('content-left-out', 'code language too long', 1),
    ]);
  });

  it('DOCE-IMPORT-4.1 scales oversized images to fit the stored dimensions', () => {
    const { file, warnings } = readMarkdown('![Wide](wide.png)\n\nSee ![Tall](tall.png)', {
      imageSize: (src) =>
        src === 'wide.png' ? { width: 200_000, height: 32 } : { width: 1, height: 250_000 },
    });
    expect(readDocumentFile(file, createDocumentSchema()).problems).toEqual([]);
    expect(file.sections[0]?.content).toMatchObject([
      { type: 'figure', attrs: { src: 'wide.png', width: 100_000, height: 16 } },
      paragraph(text('See '), {
        type: 'image',
        attrs: { src: 'tall.png', width: 1, height: 100_000 },
      }),
    ]);
    expect(warnings).toEqual([warning('formatting-left-out', 'picture size', 2)]);
  });

  it('DOCE-IMPORT-4.1 reads headings, paragraphs, quotes, rules and code', () => {
    const blocks = blocksOf(
      [
        '---',
        'title: Ignored',
        '---',
        '# Title',
        '',
        'Sub',
        '---',
        '',
        '### Third ###',
        '',
        'One line',
        'and the next.',
        '',
        '> Quoted',
        '> > Deeper',
        '',
        '***',
        '',
        '```js',
        'let a = 1;',
        '',
        '```',
        '',
        '    indented',
        '',
        '$$',
        'x^2',
        '$$',
      ].join('\n'),
    );
    expect(blocks).toEqual([
      { type: 'heading', content: [text('Title')] },
      { type: 'heading', attrs: { level: 2 }, content: [text('Sub')] },
      { type: 'heading', attrs: { level: 3 }, content: [text('Third')] },
      paragraph(text('One line and the next.')),
      {
        type: 'blockquote',
        content: [
          paragraph(text('Quoted')),
          { type: 'blockquote', content: [paragraph(text('Deeper'))] },
        ],
      },
      { type: 'rule' },
      { type: 'codeBlock', attrs: { language: 'js' }, content: [text('let a = 1;\n')] },
      { type: 'codeBlock', content: [text('indented')] },
      { type: 'mathBlock', attrs: { source: 'x^2' } },
    ]);
  });

  it('DOCE-IMPORT-4.1 reads inline formats, links, math, variables and line breaks', () => {
    const [first] = blocksOf(
      '**Bold _both_** ~~gone~~ `a*b` [site](https://example.test "t") <u>u</u> x<sup>2</sup> $E=mc^2$ {{page.current}} \\* end\\\nnext  \nlast <https://example.test/a>',
    );
    const link = { type: 'link', attrs: { href: 'https://example.test' } };
    expect(first?.content).toEqual([
      text('Bold ', 'bold'),
      { type: 'text', text: 'both', marks: [{ type: 'italic' }, { type: 'bold' }] },
      text(' '),
      text('gone', 'strike'),
      text(' '),
      text('a*b', 'code'),
      text(' '),
      {
        type: 'text',
        text: 'site',
        marks: [{ type: 'link', attrs: { ...link.attrs, title: 't' } }],
      },
      text(' '),
      text('u', 'underline'),
      text(' x'),
      text('2', 'superscript'),
      text(' '),
      { type: 'math', attrs: { source: 'E=mc^2' } },
      text(' '),
      { type: 'variable', attrs: { key: 'page.current' } },
      text(' * end'),
      { type: 'lineBreak' },
      text('next'),
      { type: 'lineBreak' },
      text('last '),
      {
        type: 'text',
        text: 'https://example.test/a',
        marks: [{ type: 'link', attrs: { href: 'https://example.test/a' } }],
      },
    ]);
  });

  it('DOCE-IMPORT-4.1 DOCE-IMPORT-4.2 recognizes the math span and still reports other spans', () => {
    const { file, warnings } = readMarkdown(
      '<span data-inline-type="latex" data-inline-content=" &#38;amp; "> &#38;amp; </span> ' +
        '<span data-inline-type="other">plain</span>',
    );
    expect(file.sections[0]?.content).toEqual([
      {
        type: 'paragraph',
        content: [{ type: 'math', attrs: { source: ' &amp; ' } }, text(' plain')],
      },
    ]);
    expect(warnings).toEqual([
      { code: 'content-left-out', count: 2, detail: '<span>', group: 'not-imported' },
    ]);
  });

  it('DOCE-IMPORT-4.1 reads nested lists, start numbers and items of several paragraphs', () => {
    const [bullets, numbers] = blocksOf(
      ['- One', '  - Inner', '- Two', '', '  More', '', '3. Third', '4. Fourth'].join('\n'),
    );
    expect(bullets).toEqual({
      type: 'bulletList',
      content: [
        {
          type: 'listItem',
          content: [
            paragraph(text('One')),
            {
              type: 'bulletList',
              content: [{ type: 'listItem', content: [paragraph(text('Inner'))] }],
            },
          ],
        },
        { type: 'listItem', content: [paragraph(text('Two')), paragraph(text('More'))] },
      ],
    });
    expect(numbers).toMatchObject({ type: 'orderedList', attrs: { start: 3 } });
    expect(numbers?.content).toHaveLength(2);
  });

  it('DOCE-IMPORT-4.1 reads tables with their caption and alignment, and figures', () => {
    const [table, figure, plain] = blocksOf(
      [
        '*Rainfall*',
        '',
        '| Day | Rain |',
        '| --- | ---: |',
        String.raw`| Mon | 4 \| 5 |`,
        '',
        '![Plot](plot.png)',
        '',
        '*The plot*',
        '',
        '![Bare](bare.png)',
      ].join('\n'),
    );
    expect(table?.attrs).toBeUndefined();
    expect(table?.content?.[0]).toEqual(storedCaption('Rainfall'));
    expect(table?.content?.[1]?.content?.map((cell) => [cell.type, cell.attrs])).toEqual([
      ['tableHeader', undefined],
      ['tableHeader', { align: 'right' }],
    ]);
    expect(table?.content?.[2]?.content?.[1]?.content).toEqual([paragraph(text('4 | 5'))]);
    expect(figure).toEqual({
      type: 'figure',
      attrs: { src: 'plot.png', alt: 'Plot', width: 320, height: 240 },
      content: [storedCaption('The plot')],
    });
    expect(plain).toEqual({
      type: 'figure',
      attrs: { src: 'bare.png', alt: 'Bare', width: 320, height: 240, captionEnabled: false },
      content: [{ type: 'caption' }],
    });
  });

  it('DOCE-IMPORT-4.1 sizes an image from its bytes or the host, and leaves out one neither sizes', () => {
    const gif =
      'data:image/gif;base64,R0lGODlhCAAEAIAAAP///wAAACH5BAEAAAAALAAAAAAIAAQAAAIEhI+pWAA7';
    const markdown = [
      '![Dot](' + gif + ')',
      '',
      '![Known](known.png)',
      '',
      'A ![Lost](lost.png) b',
    ].join('\n');
    const { file, warnings } = readMarkdown(markdown, {
      // A host's fractions round to whole pixels, and a side under one pixel is no size.
      imageSize: (src) =>
        src === 'known.png' ? { width: 63.6, height: 48.4 } : { width: 0.4, height: 10 },
    });
    const content = file.sections[0]?.content ?? [];
    expect(content.map((block) => [block.type, block.attrs?.width, block.attrs?.height])).toEqual([
      ['figure', 8, 4],
      ['figure', 64, 48],
      ['paragraph', undefined, undefined],
    ]);
    expect(content[2]).toEqual(paragraph(text('A  b')));
    expect(warnings).toMatchObject([
      { code: 'image-left-out', detail: 'lost.png (no size)', count: 1 },
    ]);
  });

  it('DOCE-IMPORT-4.1 completes short table rows at the width and alignment of the header', () => {
    const { file } = readMarkdown(
      ['| A | B | C |', '| --- | :---: | ---: |', '| One |', '| Two | | Three | Ignored |'].join(
        '\n',
      ),
    );
    const rows = file.sections[0]?.content[0]?.content?.slice(1);
    expect(rows?.map((row) => row.content?.length)).toEqual([3, 3, 3]);
    expect(rows?.[1]?.content).toEqual([
      { type: 'tableCell', content: [paragraph(text('One'))] },
      { type: 'tableCell', attrs: { align: 'center' }, content: [{ type: 'paragraph' }] },
      { type: 'tableCell', attrs: { align: 'right' }, content: [{ type: 'paragraph' }] },
    ]);
    expect(rows?.[2]?.content?.[2]?.content).toEqual([paragraph(text('Three'))]);
    const { doc } = readDocumentFile(file, createDocumentSchema());
    const table = findNode(doc, 'table');
    if (!table) throw new Error('The imported document has no table');
    expect(TableMap.get(table)).toMatchObject({ width: 3, height: 3, problems: null });
  });

  it('DOCE-IMPORT-4.1 reads footnotes and reference links where they are cited', () => {
    const [cited] = blocksOf(
      [
        'A note[^n] and [a link][ref].',
        '',
        '[^n]: The *note*',
        '  goes on.',
        '',
        '[ref]: https://example.test',
      ].join('\n'),
    );
    expect(cited?.content).toEqual([
      text('A note'),
      { type: 'footnote', content: [text('The '), text('note', 'italic'), text(' goes on.')] },
      text(' and '),
      {
        type: 'text',
        text: 'a link',
        marks: [{ type: 'link', attrs: { href: 'https://example.test' } }],
      },
      text('.'),
    ]);
  });

  it('DOCE-IMPORT-4.2 leaves out HTML blocks and unknown tags with a warning', () => {
    const read = readMarkdown('<div>\nbox\n</div>\n\nText <span>kept</span> here.\n');
    expect(read.file.sections[0]?.content).toEqual([paragraph(text('Text kept here.'))]);
    expect(read.warnings).toEqual([
      warning('content-left-out', 'HTML block', 1),
      warning('content-left-out', '<span>', 2),
    ]);
    expect(readMarkdown('').file).toEqual({ formatVersion: 1, sections: [{ content: [] }] });
  });

  it('DOCE-IMPORT-4.1 DOCE-IMPORT-4.2 uses the first definitions even when they are in nested blocks', () => {
    const read = readMarkdown(
      [
        'Read [the link][ref] and [^nested] with <samp>context</samp>.',
        '',
        '- [^nested]: Note <kbd>inside a list</kbd>.',
        '',
        '> [ref]: https://example.test/first',
        '',
        '[^nested]: <abbr>Duplicate definition</abbr>',
        '',
        '[ref]: https://example.test/second',
        '',
        '<div>Last block</div>',
      ].join('\n'),
    );
    expect(read.file.sections[0]?.content[0]?.content).toEqual([
      text('Read '),
      {
        type: 'text',
        text: 'the link',
        marks: [{ type: 'link', attrs: { href: 'https://example.test/first' } }],
      },
      text(' and '),
      { type: 'footnote', content: [text('Note inside a list.')] },
      text(' with context.'),
    ]);
    expect(read.warnings).toEqual([
      warning('content-left-out', '<samp>', 2),
      warning('content-left-out', '<kbd>', 2),
      warning('content-left-out', 'HTML block', 1),
    ]);
    expect(() => readDocumentFile(read.file, createDocumentSchema())).not.toThrow();
  });

  it('DOCE-IMPORT-4.2 reports omitted inline and block HTML in source order', () => {
    const read = readMarkdown(
      [
        '> Before *<span>one</span>* and [a link][ref].',
        '> <div>omitted</div>',
        '',
        '| Heading |',
        '| ------- |',
        '| <kbd>two</kbd> <span>three</span> |',
        '',
        '<div>also omitted</div>',
        '',
        '[ref]: https://example.test',
      ].join('\n'),
    );
    expect(read.warnings).toEqual([
      warning('content-left-out', '<span>', 4),
      warning('content-left-out', 'HTML block', 2),
      warning('content-left-out', '<kbd>', 2),
    ]);
    expect(read.file.sections[0]?.content[0]?.content?.[0]?.content).toContainEqual({
      type: 'text',
      text: 'a link',
      marks: [{ type: 'link', attrs: { href: 'https://example.test' } }],
    });
  });

  it('DOCE-IMPORT-4.2 reports warnings where each used footnote is defined once', () => {
    const read = readMarkdown(
      [
        '[^early]: <small>Earlier definition</small>',
        '',
        '- First [^late] and <kbd>inline</kbd>.',
        '',
        '  <div>omitted</div>',
        '',
        'Late again [^late], early [^early].',
        '',
        '[^late]: <span>Later definition</span>',
        '',
        '[^unused]: Text <abbr>Unused definition</abbr>',
      ].join('\n'),
    );
    expect(read.warnings).toEqual([
      warning('content-left-out', '<small>', 2),
      warning('content-left-out', '<kbd>', 2),
      warning('content-left-out', 'HTML block', 1),
      warning('content-left-out', '<span>', 2),
    ]);
    const [list, last] = read.file.sections[0]?.content ?? [];
    const firstNote = list?.content?.[0]?.content?.[0]?.content?.[1];
    const repeatNote = last?.content?.[1];
    expect(firstNote).toEqual({ type: 'footnote', content: [text('Later definition')] });
    expect(repeatNote).toEqual(firstNote);
    expect(repeatNote?.content?.[0]).not.toBe(firstNote?.content?.[0]);
  });

  it('DOCE-IMPORT-4.2 DOCE-IMPORT-4.4 applies the nesting limit only to notes read by a citation', () => {
    const definition = `[^deep]:\n    ${'>'.repeat(40)} Deep definition`;
    expect(readMarkdown(definition).warnings).toEqual([]);
    const read = readMarkdown(`Cited[^deep] and cited again[^deep].\n\n${definition}`);
    expect(read.warnings).toEqual([warning('content-left-out', 'nesting', 1)]);
    const notes = read.file.sections[0]?.content[0]?.content?.filter(
      (node) => node.type === 'footnote',
    );
    expect(notes).toEqual(
      Array.from({ length: 2 }, () => ({
        type: 'footnote',
        content: [text('Deep definition')],
      })),
    );
  });

  it('DOCE-IMPORT-4.3 reads back what the writer writes for every regression document', () => {
    const schema = createDocumentSchema();
    const files = readdirSync(documents).filter((name) => name.endsWith('.json'));
    expect(files.length).toBeGreaterThan(40);
    for (const name of files) {
      const file = readRegressionDocument(name.slice(0, -'.json'.length));
      const written = writeMarkdown(file);
      const read = readMarkdown(written);
      const again = writeMarkdown(read.file);
      if (LOSSY.get(name)) expect(writeMarkdown(readMarkdown(again).file), name).toBe(again);
      else expect(trimmed(again), name).toBe(trimmed(written));
      expect(() => readDocumentFile(read.file, schema), name).not.toThrow();
    }
  });
});

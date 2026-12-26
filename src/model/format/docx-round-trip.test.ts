// @vitest-environment node
// Every document of the regression set, exported to a word processing document and read back with
// the library's reader: the document keeps its sections, its block structure, its headings,
// paragraph levels and styles, and its footnotes. A document with content Word export writes with
// a loss, or that the reader does not yet read back, is listed with the gap: it keeps its sections
// and footnotes, and its blocks must still differ, so a fixed gap fails until it leaves the list.

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readDocumentFixture, readTemplateFixture } from '../../../test/stored-file-fixtures.js';
import { readDocx } from '../../import/index.js';
import type { Fields } from '../../utils/value-guards.js';
import type { DocumentFile, StoredNode } from './document-format.js';
import { writeDocx } from './docx.js';
import { keepAcceptedContent } from './left-out.js';
import type { TemplateFile } from './template-format.js';
import { resolveTemplateFile } from './template-format-resolve.js';
const root = join(import.meta.dirname, '../../../test/fixtures/documents');
const templates = new Map(
  readdirSync(join(root, 'templates')).map((file) => [
    file.replace(/\.json$/, ''),
    readTemplateFixture(join(root, 'templates', file)),
  ]),
);
const documents = readdirSync(root)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => ({
    name: file.replace(/\.json$/, ''),
    file: readDocumentFixture(join(root, file)),
  }));

/** The documents that do not round-trip block for block, and why. */
const GAPS = new Map<string, string>([
  ['block-numbers', 'columns are written as their blocks, linked code as code'],
  ['blockquotes', 'quotes nested in quotes are written flat'],
  ['caption-numbering', 'lists of contents, figures and display math'],
  ['code-block-stress', 'linked code is written as code'],
  ['columns', 'columns are written as their blocks'],
  ['contents-lists', 'lists of contents are written as a field or left out'],
  ['cross-references', 'display math is written as a paragraph'],
  ['custom-styles-in-containers', 'columns are written as their blocks'],
  ['figures', 'a figure with no address is written as its alternative text'],
  ['linked-code', 'linked code is written as code'],
  ['long-mixed', 'lists of contents, figures and display math'],
  ['math', 'display math is written as a paragraph'],
  ['nested-lists-continued', 'a list in a quote is written after it'],
  ['oversized-blocks', 'code in a quote is written after it'],
  ['roman-and-alpha-numbering', 'lists of contents are written as a field'],
  ['roman-numbering-coverage', 'lists of contents, figures and display math'],
  ['scripts', 'scripts are written as their output'],
  ['template-blocks-and-variables', 'template blocks are written as their content'],
]);

function templateOf(file: DocumentFile): TemplateFile {
  const own = templates.get(file.template?.id ?? '');
  if (!own) throw new Error(`No template ${String(file.template?.id)}`);
  return resolveTemplateFile(own, { loadTemplate: (id) => templates.get(id) ?? null });
}

// A block's shape: its type, with a heading's level, a paragraph's level and style, a list's items.
function shapeOf(node: StoredNode): string {
  const attrs = node.attrs ?? {};
  switch (node.type) {
    case 'heading':
      return attrs.title === true
        ? 'title'
        : `h${String(attrs.level ?? 1)}${attrs.style ? `.${String(attrs.style)}` : ''}`;
    case 'paragraph':
      return `p${String(attrs.level ?? 1)}${attrs.style ? `.${String(attrs.style)}` : ''}`;
    default:
      return node.type;
  }
}

// A one-pixel PNG, the file the host hands in for every picture's address.
const PIXEL = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (char) => char.charCodeAt(0),
);
const images = () => ({ bytes: PIXEL });

const shapes = (content: readonly StoredNode[]) =>
  keepAcceptedContent(content, 'accepted').map(shapeOf);

function count(content: readonly StoredNode[], type: string): number {
  return keepAcceptedContent(content, 'accepted').reduce(
    (sum, node) => sum + (node.type === type ? 1 : 0) + count(node.content ?? [], type),
    0,
  );
}

describe.each(documents)(
  'the regression document $name through Word and back',
  ({ name, file }) => {
    it('DOCE-FORMAT-5.8 keeps its sections, blocks and footnotes', async () => {
      const template = templateOf(file);
      const read = await readDocx(writeDocx(file, { template, images }), { template });
      if (!read.ok) throw new Error(read.error.message);
      expect(read.value.file.sections.map((section) => section.name ?? null)).toEqual(
        file.sections.map((section) => section.name ?? null),
      );
      const written = read.value.file.sections.map((section) => shapes(section.content));
      const stored = file.sections.map((section) => shapes(section.content));
      if (GAPS.get(name)) expect(written).not.toEqual(stored);
      else expect(written).toEqual(stored);
      read.value.file.sections.forEach((section, index) => {
        const original = file.sections[index]?.content ?? [];
        expect(count(section.content, 'footnote')).toBe(count(original, 'footnote'));
      });
    });
  },
);

describe('a caption through Word and back', () => {
  it('DOCE-FORMAT-5.8 DOCE-IMPORT-2.10 keeps a table caption’s formats and its footnote', async () => {
    const template = templateOf(documents[0]?.file ?? { formatVersion: 1, sections: [] });
    const caption: StoredNode = {
      type: 'caption',
      content: [
        { type: 'text', text: 'Rain ' },
        { type: 'text', text: 'by year', marks: [{ type: 'bold' }] },
        { type: 'footnote', attrs: { id: 'n1' }, content: [{ type: 'text', text: 'Measured.' }] },
      ],
    };
    const cell = { type: 'paragraph', content: [{ type: 'text', text: 'Cell' }] };
    const file: DocumentFile = {
      formatVersion: 1,
      template: documents[0]?.file.template ?? null,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'table',
              content: [
                caption,
                { type: 'tableRow', content: [{ type: 'tableCell', content: [cell] }] },
              ],
            },
          ],
        },
      ],
    };
    const read = await readDocx(writeDocx(file, { template }), { template });
    if (!read.ok) throw new Error(read.error.message);
    const table = read.value.file.sections[0]?.content.find((node) => node.type === 'table');
    const content = table?.content?.[0]?.content ?? [];
    expect(content.slice(0, 2)).toEqual(caption.content?.slice(0, 2));
    expect(content[2]?.type).toBe('footnote');
    expect(content[2]?.content?.[0]?.text?.trim()).toBe('Measured.');
  });
});

async function roundTrip(content: StoredNode[], suggestions?: 'accepted' | 'rejected') {
  const file: DocumentFile = { formatVersion: 1, sections: [{ content }] };
  const read = await readDocx(writeDocx(file, { suggestions }));
  if (!read.ok) throw new Error(read.error.message);
  return read.value.file.sections[0]?.content ?? [];
}

const paragraphWith = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

const cellWith = (text: string, attrs?: Fields): StoredNode => ({
  type: 'tableCell',
  attrs,
  content: [paragraphWith(text)],
});

const rowWith = (...content: StoredNode[]): StoredNode => ({ type: 'tableRow', content });

const itemWith = (text: string, nested?: StoredNode): StoredNode => ({
  type: 'listItem',
  content: [paragraphWith(text), ...(nested ? [nested] : [])],
});

const listWith = (start: number, ...content: StoredNode[]): StoredNode => ({
  type: 'orderedList',
  attrs: { start },
  content,
});

describe('round trips of individual blocks', () => {
  it('DOCE-FORMAT-5.7 DOCE-IMPORT-2.7 preserves multiline comment entries and replies', async () => {
    const content: StoredNode[] = [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Quoted',
            marks: [{ type: 'comment', attrs: { thread: 'review' } }],
          },
        ],
      },
    ];
    const file: DocumentFile = { formatVersion: 1, sections: [{ content }] };
    const entries = [
      { author: 'Ada', text: 'First line\n\nLast line\n' },
      { author: 'Jo', text: '\nReply line\nSecond line' },
    ];
    const read = await readDocx(
      writeDocx(file, { comments: { threads: [{ id: 'review', state: 'open', entries }] } }),
      { review: 'keep' },
    );
    if (!read.ok) throw new Error(read.error.message);
    expect(read.value.comments).toMatchObject([{ quote: 'Quoted', entries }]);
  });

  it('DOCE-FORMAT-5.8 DOCE-IMPORT-2.4 keeps both spans of a merged cell without adding cells', async () => {
    const wide = cellWith('Merged', { colspan: 2, rowspan: 2, colwidth: [90, 130] });
    const first = cellWith('First row', { colwidth: [140] });
    const second = cellWith('Second row', { colwidth: [140] });
    const table: StoredNode = { type: 'table', content: [rowWith(wide, first), rowWith(second)] };
    const [read] = await roundTrip([table]);
    expect(read?.content?.filter((node) => node.type === 'tableRow')).toEqual(table.content);
  });

  it('DOCE-FORMAT-5.8 keeps the independent starts of nested ordered lists', async () => {
    const nested = listWith(7, itemWith('Seven'), itemWith('Eight'));
    const later = listWith(3, itemWith('Three'));
    const list = listWith(4, itemWith('Four', nested), itemWith('Five', later));
    expect(await roundTrip([list])).toEqual([list]);
  });

  it('DOCE-FORMAT-5.8 restores the prior formats and link when rejecting a change', async () => {
    const before = [
      { type: 'italic' },
      { type: 'link', attrs: { href: 'https://example.com/old' } },
    ];
    const after = [{ type: 'bold' }, { type: 'link', attrs: { href: 'https://example.com/new' } }];
    const run = {
      type: 'text',
      text: 'Styled',
      marks: [...after, { type: 'formatChange', attrs: { before } }],
    };
    const paragraph = { type: 'paragraph', content: [run] };
    const accepted = await roundTrip([paragraph]);
    const rejected = await roundTrip([paragraph], 'rejected');
    expect(accepted[0]?.content?.[0]?.marks).toEqual(expect.arrayContaining(after));
    expect(rejected[0]?.content?.[0]?.marks).toEqual(expect.arrayContaining(before));
    expect(rejected[0]?.content?.[0]?.marks).toHaveLength(before.length);
  });

  it('DOCE-FORMAT-5.8 DOCE-FORMAT-5.10 points a restored internal link at its original target', async () => {
    const content: StoredNode[] = [
      {
        type: 'heading',
        attrs: { level: 1, id: '0000000a' },
        content: [{ type: 'text', text: 'Original' }],
      },
      {
        type: 'heading',
        attrs: { level: 1, id: '0000000b' },
        content: [{ type: 'text', text: 'Changed' }],
      },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Jump',
            marks: [
              { type: 'link', attrs: { href: '#0000000b' } },
              {
                type: 'formatChange',
                attrs: { before: [{ type: 'link', attrs: { href: '#0000000a' } }] },
              },
            ],
          },
        ],
      },
    ];
    const [original, , paragraph] = await roundTrip(content, 'rejected');
    const target = original?.attrs?.id;
    expect(target).toEqual(expect.any(String));
    expect(paragraph?.content?.[0]?.marks).toEqual([
      { type: 'link', attrs: { href: `#${String(target)}` } },
    ]);
  });

  it('DOCE-FORMAT-5.10 keeps internal links from section and template page regions', async () => {
    const linked: StoredNode = {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Jump', marks: [{ type: 'link', attrs: { href: '#0000000a' } }] },
      ],
    };
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          header: { content: [linked] },
          content: [
            {
              type: 'heading',
              attrs: { level: 1, id: '0000000a' },
              content: [{ type: 'text', text: 'Target' }],
            },
          ],
        },
      ],
    };
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'page-region-links',
      footer: { content: [{ type: 'blockquote', content: [linked] }] },
    };
    const read = await readDocx(writeDocx(file, { template }));
    if (!read.ok) throw new Error(read.error.message);
    const [section] = read.value.file.sections;
    const target = section?.content[0]?.attrs?.id;
    expect(target).toEqual(expect.any(String));
    const mark = { type: 'link', attrs: { href: `#${String(target)}` } };
    expect(section?.header?.content?.[0]?.content?.[0]?.marks).toEqual([mark]);
    expect(section?.footer?.content?.[0]?.content?.[0]?.content?.[0]?.marks).toEqual([mark]);
  });
});

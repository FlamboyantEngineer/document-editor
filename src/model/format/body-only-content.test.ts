import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import {
  type DocumentFile,
  isDocumentFormatError,
  readDocumentFile,
  type StoredNode,
  writeDocumentFile,
} from '../index.js';

const fileOf = (content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  template: null,
  sections: [{ name: 'body', content }],
});

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (value: string): StoredNode => ({ type: 'paragraph', content: [text(value)] });
const PAGE_BREAK: StoredNode = { type: 'pageBreak' };
const CONTENTS: StoredNode = { type: 'contents' };
const footnote = (content: StoredNode[]): StoredNode => ({
  type: 'footnote',
  attrs: { id: 'note-1' },
  content,
});
const table = (cell: StoredNode[]): StoredNode => ({
  type: 'table',
  content: [
    { type: 'caption' },
    { type: 'tableRow', content: [{ type: 'tableCell', content: cell }] },
  ],
});

// The stored type each misplaced kind is named by.
const TYPES = new Map([
  ['a page break', 'pageBreak'],
  ['a list of contents', 'contents'],
  ['a footnote marker', 'footnote'],
  ['a script block', 'script'],
  ['a template block', 'templateBlock'],
]);

// A body-only node where it cannot stand, and the stored type that holds it.
const CASES: [string, string, StoredNode][] = [
  ['a page break', 'table_cell', table([paragraph('A'), PAGE_BREAK])],
  [
    'a page break',
    'list_item',
    { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('A'), PAGE_BREAK] }] },
  ],
  [
    'a footnote marker',
    'footnote_reference',
    {
      type: 'paragraph',
      content: [text('A'), footnote([text('Note'), footnote([text('Inner')])])],
    },
  ],
  [
    'a script block',
    'script_block',
    { type: 'script', attrs: { source: 'return 1' }, content: [{ type: 'script' }] },
  ],
  [
    'a template block',
    'dynamic_template',
    { type: 'templateBlock', content: [paragraph('A'), { type: 'templateBlock' }] },
  ],
];

describe('body-only content (DOCE-FORMAT-1.9)', () => {
  it.each(CASES)(
    'DOCE-FORMAT-1.9 refuses %s in a %s and leaves it out when lenient',
    (name, container, node) => {
      const file = fileOf([node]);
      let error: Error | undefined;
      try {
        readDocumentFile(file, documentSchema);
      } catch (error_) {
        if (error_ instanceof Error) error = error_;
      }
      expect(isDocumentFormatError(error)).toBe(true);
      expect(error?.message).toContain(`${name} cannot stand in ${container}`);
      for (const unknown of ['drop', 'keep'] as const) {
        const { doc, problems } = readDocumentFile(file, documentSchema, { unknown });
        expect(problems).toEqual([
          expect.objectContaining({
            message: `${name} cannot stand in ${container}`,
            kept: false,
          }),
        ]);
        // The misplaced node alone is left out.
        const count = (value: DocumentFile) =>
          JSON.stringify(value).split(`"type":"${TYPES.get(name) ?? name}"`).length - 1;
        expect(count(writeDocumentFile(doc))).toBe(count(file) - 1);
      }
    },
  );

  it('DOCE-FORMAT-1.9 reads a page break in a section flow or a quote, and a list of contents in a cell', () => {
    const quote: StoredNode = { type: 'blockquote', content: [paragraph('Q'), PAGE_BREAK] };
    const file = fileOf([paragraph('A'), PAGE_BREAK, quote, table([CONTENTS]), paragraph('B')]);
    const { doc, problems } = readDocumentFile(file, documentSchema);
    expect(problems).toEqual([]);
    expect(writeDocumentFile(doc).sections[0]?.content).toEqual(file.sections[0]?.content);
  });
});

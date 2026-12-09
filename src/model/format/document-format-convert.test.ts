import { describe, expect, it } from 'vitest';
import { documentSchema, findNode } from '../../../test/document-markup.js';
import { expectDocumentFile } from '../../../test/stored-files.js';
import { type Fields, isString } from '../../utils/value-guards.js';
import {
  type DocumentFile,
  isDocumentFile,
  readDocumentFile,
  readHtml,
  type StoredNode,
  writeDocumentFile,
  writeHtml,
} from '../index.js';

const POSTER: StoredNode = { type: 'poster', attrs: { size: 'A1' }, content: [] };
const BADGE: StoredNode = { type: 'badge', attrs: { tone: 'info' } };

// One problem of each kind: an unknown block, an unknown inline node, an unknown attribute, an
// unknown mark, and a list item where its parent allows none.
const FILE: DocumentFile = {
  formatVersion: 1,
  template: null,
  sections: [
    {
      name: 'body',
      content: [
        {
          type: 'paragraph',
          attrs: { id: '0000000a', size: 3 },
          content: [
            { type: 'text', text: 'Plain ', marks: [{ type: 'glow' }] },
            BADGE,
            { type: 'text', text: ' end' },
          ],
        },
        POSTER,
        { type: 'listItem', content: [{ type: 'paragraph' }] },
      ],
    },
  ],
};

const mention = (marks: StoredNode['marks']): DocumentFile => ({
  formatVersion: 1,
  sections: [{ content: [{ type: 'paragraph', content: [{ type: 'mention', marks }] }] }],
});

const read = (content: StoredNode[]) =>
  readDocumentFile(
    { formatVersion: 1, sections: [{ content: [{ type: 'table', content }] }] },
    documentSchema,
  );

describe('lenient reading', () => {
  it('DOCE-FORMAT-1.5 preserves malformed stored math under keep and reports what a drop loses', () => {
    for (const math of [
      { type: 'mathBlock', attrs: { source: 12 } },
      {
        type: 'mathBlock',
        attrs: { source: 'x' },
        content: [{ type: 'text', text: 'another source' }],
      },
    ]) {
      const file: DocumentFile = { formatVersion: 1, sections: [{ content: [math] }] };
      expect(() => readDocumentFile(file, documentSchema)).toThrow();
      const dropped = readDocumentFile(file, documentSchema, { unknown: 'drop' });
      expect(dropped.problems).toHaveLength(1);
      expect(writeDocumentFile(dropped.doc).sections[0]?.content[0]?.attrs?.source).toBe(
        isString(math.attrs.source) ? 'x' : '',
      );
      const kept = readDocumentFile(file, documentSchema, { unknown: 'keep' });
      expect(kept.problems).toMatchObject([{ kept: true }]);
      expect(writeDocumentFile(kept.doc).sections[0]?.content).toEqual([math]);
    }
  });

  it('DOCE-FORMAT-1.5 throws at the first problem by default', () => {
    expect(() => readDocumentFile(FILE, documentSchema)).toThrow(
      'sections[0].content[0]: unknown attribute size',
    );
  });

  it('DOCE-FORMAT-1.5 reports extra figure children and preserves them under keep', () => {
    const caption = { type: 'caption', content: [{ type: 'text', text: 'Cat' }] };
    const figure = {
      type: 'figure',
      attrs: { src: 'cat.png', width: 40, height: 30 },
      content: [caption, { type: 'paragraph' }],
    };
    const file: DocumentFile = { formatVersion: 1, sections: [{ content: [figure] }] };
    expect(() => readDocumentFile(file, documentSchema)).toThrow(
      'sections[0].content[0].content[1]: figure does not allow paragraph',
    );
    const dropped = readDocumentFile(file, documentSchema, { unknown: 'drop' });
    expect(dropped.problems).toMatchObject([
      { path: 'sections[0].content[0].content[1]', kept: false },
    ]);
    expect(writeDocumentFile(dropped.doc).sections[0]?.content[0]?.content).toEqual([caption]);
    const kept = readDocumentFile(file, documentSchema, { unknown: 'keep' });
    expect(kept.problems.at(-1)?.kept).toBe(true);
    expect(writeDocumentFile(kept.doc).sections[0]?.content).toEqual([figure]);
  });

  it('DOCE-FORMAT-1.4 locates caption errors and table children by their stored indices', () => {
    expect(() => read([{ type: 'caption', marks: [{ type: 'glow' }] }])).toThrow(
      'sections[0].content[0].content[0].marks[0]',
    );
    expect(() => read([{ type: 'caption' }, POSTER])).toThrow(
      'sections[0].content[0].content[1]: unknown node poster',
    );
  });

  it('DOCE-FORMAT-1.5 drops what it cannot read and lists each problem', () => {
    const { doc, problems } = readDocumentFile(FILE, documentSchema, { unknown: 'drop' });
    expect(problems).toEqual([
      { path: 'sections[0].content[0]', message: 'unknown attribute size', kept: false },
      {
        path: 'sections[0].content[0].content[0].marks[0]',
        message: 'unknown mark glow',
        kept: false,
      },
      { path: 'sections[0].content[0].content[1]', message: 'unknown node badge', kept: false },
      { path: 'sections[0].content[1]', message: 'unknown node poster', kept: false },
      {
        path: 'sections[0].content[2]',
        message: 'page_content does not allow list_item',
        kept: false,
      },
    ]);
    expect(findNode(doc, 'paragraph')?.textContent).toBe('Plain  end');
    expect(writeDocumentFile(doc).sections[0]?.content).toEqual([
      {
        type: 'paragraph',
        attrs: { id: '0000000a' },
        content: [{ type: 'text', text: 'Plain  end' }],
      },
    ]);
  });

  it('DOCE-FORMAT-1.5 keeps unknown nodes whole and writes them back unchanged', () => {
    const { doc, problems } = readDocumentFile(FILE, documentSchema, { unknown: 'keep' });
    expect(problems.filter((problem) => problem.kept).map((problem) => problem.message)).toEqual([
      'unknown node badge',
      'unknown node poster',
    ]);
    expect(findNode(doc, 'kept_inline')?.attrs.stored).toEqual(BADGE);
    expect(findNode(doc, 'kept_block')?.attrs.stored).toEqual(POSTER);
    expect(writeDocumentFile(doc).sections[0]?.content).toEqual([
      {
        type: 'paragraph',
        attrs: { id: '0000000a' },
        content: [{ type: 'text', text: 'Plain ' }, BADGE, { type: 'text', text: ' end' }],
      },
      POSTER,
    ]);
  });

  it('DOCE-FORMAT-1.5 lists the keys and section settings the format does not know', () => {
    const file = expectDocumentFile({
      formatVersion: 1,
      sections: [{ name: 'body', columns: 2, content: [] }],
      owner: 'ada',
    });
    expect(() => readDocumentFile(file, documentSchema)).toThrow('owner: unknown key owner');
    const { problems } = readDocumentFile(file, documentSchema, { unknown: 'keep' });
    expect(problems).toEqual([
      { path: 'owner', message: 'unknown key owner', kept: false },
      { path: 'sections[0].columns', message: 'unknown setting columns', kept: false },
    ]);
  });

  it('DOCE-FORMAT-1.5 keeps unknown nodes through HTML, as a copy and a paste carry them', () => {
    const { doc } = readDocumentFile(FILE, documentSchema, { unknown: 'keep' });
    const back = readHtml(writeHtml(doc, document), documentSchema, document);
    expect(findNode(back, 'kept_inline')?.attrs.stored).toEqual(BADGE);
    expect(findNode(back, 'kept_block')?.attrs.stored).toEqual(POSTER);
    // A placeholder whose stored node is not one is left out.
    const forged = readHtml(
      '<p>x</p><div data-kept-node="&quot;text&quot;"></div>',
      documentSchema,
      document,
    );
    expect(findNode(forged, 'kept_block')).toBeUndefined();
  });

  it('DOCE-FORMAT-1.5 keeps a known node whose content its type does not allow', () => {
    const table: StoredNode = { type: 'table', content: [{ type: 'paragraph' }] };
    const file: DocumentFile = { formatVersion: 1, sections: [{ content: [table] }] };
    const { doc, problems } = readDocumentFile(file, documentSchema, { unknown: 'keep' });
    expect(problems.at(-1)).toEqual({
      path: 'sections[0].content[0]',
      message: 'table cannot be read',
      kept: true,
    });
    expect(writeDocumentFile(doc).sections[0]?.content).toEqual([table]);
  });

  it('DOCE-FORMAT-1.5 drops a mark it cannot read from a node that is not text', () => {
    const marks = [{ type: 'glow' }, { type: 'bold' }];
    expect(() => readDocumentFile(mention(marks), documentSchema)).toThrow(
      'sections[0].content[0].content[0].marks[0]: unknown mark glow',
    );
    const { doc, problems } = readDocumentFile(mention(marks), documentSchema, { unknown: 'drop' });
    expect(problems.map((problem) => problem.message)).toEqual(['unknown mark glow']);
    expect(writeDocumentFile(doc).sections[0]?.content[0]?.content).toEqual([
      { type: 'mention', marks: [{ type: 'bold' }] },
    ]);
  });

  it('DOCE-FORMAT-1.5 keeps a footnote whose text holds an unknown node, with its text', () => {
    const footnote: StoredNode = {
      type: 'footnote',
      attrs: { id: 'fn1' },
      content: [{ type: 'text', text: 'See ' }, BADGE],
    };
    const cited: StoredNode = {
      type: 'paragraph',
      content: [{ type: 'text', text: 'Cited' }, footnote],
    };
    const file: DocumentFile = { formatVersion: 1, sections: [{ content: [cited] }] };
    const { doc, problems } = readDocumentFile(file, documentSchema, { unknown: 'keep' });
    expect(problems).toEqual([
      {
        path: 'sections[0].content[0].content[1].content[1]',
        message: 'unknown node badge',
        kept: true,
      },
    ]);
    expect(findNode(doc, 'footnote_entry')?.textContent).toBe('See ');
    expect(writeDocumentFile(doc).sections[0]?.content).toEqual([cited]);
  });

  it('DOCE-FORMAT-1.5 keeps a footnote whole when its text cannot be read', () => {
    const block: StoredNode = { type: 'paragraph', content: [{ type: 'text', text: 'A block' }] };
    const footnote: StoredNode = { type: 'footnote', attrs: { id: 'fn1' }, content: [block] };
    const cited: StoredNode = {
      type: 'paragraph',
      content: [{ type: 'text', text: 'Cited' }, footnote],
    };
    const file: DocumentFile = { formatVersion: 1, sections: [{ content: [cited] }] };
    const { doc, problems } = readDocumentFile(file, documentSchema, { unknown: 'keep' });
    expect(problems.at(-1)).toEqual({
      path: 'sections[0].content[0].content[1]',
      message: 'footnote cannot be read',
      kept: true,
    });
    expect(findNode(doc, 'footnote_reference')).toBeUndefined();
    expect(writeDocumentFile(doc).sections[0]?.content).toEqual([cited]);
  });

  it('DOCE-FORMAT-1.5 DOCE-SCHEMA-3.14 drops an image or a figure without a size, and names what it lacks', () => {
    const file: DocumentFile = {
      formatVersion: 1,
      template: null,
      sections: [
        {
          name: 'body',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'A ' },
                { type: 'image', attrs: { src: 'a.png', width: 16 } },
                { type: 'text', text: ' b' },
              ],
            },
            { type: 'figure', attrs: { src: 'b.png', width: 0, height: 20 } },
            { type: 'figure', attrs: { src: 'c.png', width: 40, height: 30 } },
          ],
        },
      ],
    };
    expect(() => readDocumentFile(file, documentSchema)).toThrow(
      'sections[0].content[0].content[1]: image has no height',
    );
    const { doc, problems } = readDocumentFile(file, documentSchema, { unknown: 'drop' });
    expect(problems).toEqual([
      { path: 'sections[0].content[0].content[1]', message: 'image has no height', kept: false },
      {
        path: 'sections[0].content[1]',
        message: 'attribute width cannot be read: it must be a positive number of pixels',
        kept: false,
      },
      { path: 'sections[0].content[1]', message: 'figure cannot be read', kept: false },
    ]);
    expect(findNode(doc, 'paragraph')?.textContent).toBe('A  b');
    expect(findNode(doc, 'figure')?.attrs).toMatchObject({ src: 'c.png', width: 40 });
    // A session's read keeps them whole, so a save writes them back as they were.
    const kept = readDocumentFile(file, documentSchema, { unknown: 'keep' });
    expect(kept.problems.filter((problem) => problem.kept)).toHaveLength(2);
    const written = writeDocumentFile(kept.doc).sections[0]?.content;
    expect(written?.slice(0, 2)).toEqual(file.sections[0]?.content.slice(0, 2));
  });

  it('DOCE-FORMAT-1.5 still refuses a file that is not a stored document', () => {
    expect(isDocumentFile({ formatVersion: 2, sections: [] })).toBe(false);
  });
});

describe('attributes not of their kind', () => {
  const plain: StoredNode = {
    type: 'tableCell',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Volt' }] }],
  };
  const cell = (attrs: Fields): StoredNode => ({ ...plain, attrs });
  const table: StoredNode = {
    type: 'table',
    content: [{ type: 'tableRow', content: [cell({ colspan: 100_000 }), cell({ rowspan: '2' })] }],
  };
  const linked: StoredNode = { type: 'text', text: 'site', marks: [{ type: 'link', attrs: {} }] };
  const file: DocumentFile = {
    formatVersion: 1,
    sections: [{ content: [table, { type: 'paragraph', content: [linked] }] }],
  };
  const row = 'sections[0].content[0].content[0]';

  it('DOCE-FORMAT-1.4 names an attribute whose value is not of its kind', () => {
    expect(() => readDocumentFile(file, documentSchema)).toThrow(
      `${row}.content[0]: attribute colspan cannot be read: a cell spans 1 to 1000 rows or columns`,
    );
  });

  it('DOCE-FORMAT-1.5 leaves the attribute out, so it takes its default, and reads the rest', () => {
    for (const unknown of ['drop', 'keep'] as const) {
      const { doc, problems } = readDocumentFile(file, documentSchema, { unknown });
      expect(problems).toEqual([
        {
          path: `${row}.content[0]`,
          message: 'attribute colspan cannot be read: a cell spans 1 to 1000 rows or columns',
          kept: false,
        },
        {
          path: `${row}.content[1]`,
          message: 'attribute rowspan cannot be read: a cell spans 1 to 1000 rows or columns',
          kept: false,
        },
        {
          path: 'sections[0].content[1].content[0].marks[0]',
          message: 'a link mark cannot be read',
          kept: false,
        },
      ]);
      expect(() => {
        doc.check();
      }).not.toThrow();
      expect(writeDocumentFile(doc).sections[0]?.content).toEqual([
        {
          type: 'table',
          content: [{ type: 'caption' }, { type: 'tableRow', content: [plain, plain] }],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'site' }] },
      ]);
    }
  });
});

const contributor = (author: string) => ({ type: 'contributor', attrs: { author } });

describe('marks that exclude each other', () => {
  const marks = [contributor('u2'), { type: 'bold' }, contributor('u1')];
  const file: DocumentFile = {
    formatVersion: 1,
    sections: [
      { content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Streamed', marks }] }] },
    ],
  };
  const path = 'sections[0].content[0].content[0].marks[0]';
  const message = 'a contributor mark excludes this contributor mark';

  it('DOCE-FORMAT-1.4 names the mark another mark of its node excludes', () => {
    expect(() => readDocumentFile(file, documentSchema)).toThrow(`${path}: ${message}`);
  });

  it('DOCE-FORMAT-1.5 keeps the first of them in canonical order and reads the rest', () => {
    for (const unknown of ['drop', 'keep'] as const) {
      const { doc, problems } = readDocumentFile(file, documentSchema, { unknown });
      expect(problems).toEqual([{ path, message, kept: false }]);
      const written = writeDocumentFile(doc).sections[0]?.content[0]?.content?.[0];
      expect(written).toEqual({
        type: 'text',
        text: 'Streamed',
        marks: [{ type: 'bold' }, contributor('u1')],
      });
    }
  });
});

const comment = (thread: string) => ({ type: 'comment', attrs: { thread } });

describe('mark order on reading', () => {
  it('DOCE-FORMAT-1.2 reads overlapping marks of one type in canonical order', () => {
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Shared', marks: [comment('t2'), comment('t1')] }],
            },
          ],
        },
      ],
    };
    const { doc } = readDocumentFile(file, documentSchema);
    const written = writeDocumentFile(doc).sections[0]?.content[0]?.content?.[0];
    expect(written?.marks).toEqual([comment('t1'), comment('t2')]);
  });
});

const ids = (doc: ReturnType<typeof readDocumentFile>['doc'], name: string) => {
  const found: unknown[] = [];
  doc.descendants((node) => {
    if (node.type.name === name) found.push(node.attrs.footnoteId);
    return true;
  });
  return found;
};

const note = (text: string, id?: string): StoredNode => {
  const node: StoredNode = { type: 'footnote' };
  if (id) node.attrs = { id };
  node.content = [{ type: 'text', text }];
  return node;
};

describe('footnote ids on reading', () => {
  it.each(['drop', 'keep'] as const)(
    'DOCE-FORMAT-1.5 omits footnote entries whose markers are lost under %s',
    (unknown) => {
      const malformedFigure: StoredNode = {
        type: 'figure',
        content: [{ type: 'caption', content: [note('In a figure without a size', 'caption')] }],
      };
      const retained: StoredNode = { type: 'paragraph', content: [note('Retained', 'body')] };
      const file: DocumentFile = {
        formatVersion: 1,
        sections: [
          {
            content: [
              {
                type: 'listItem',
                content: [{ type: 'paragraph', content: [note('In a stray list item', 'list')] }],
              },
              malformedFigure,
              retained,
            ],
          },
        ],
      };
      const { doc } = readDocumentFile(file, documentSchema, { unknown });
      expect(ids(doc, 'footnote_reference')).toEqual(['body']);
      expect(ids(doc, 'footnote_entry')).toEqual(['body']);
      expect(writeDocumentFile(doc).sections[0]?.content).toEqual(
        unknown === 'keep' ? [malformedFigure, retained] : [retained],
      );
    },
  );

  it('DOCE-FORMAT-1.2 gives a footnote stored without an id, or with a repeated one, an id of its own', () => {
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          content: [
            {
              type: 'paragraph',
              content: [note('First'), note('Second', '00000001'), note('Third', '00000001')],
            },
          ],
        },
      ],
    };
    const { doc } = readDocumentFile(file, documentSchema);
    expect(ids(doc, 'footnote_reference')).toEqual(['00000002', '00000001', '00000003']);
    expect(ids(doc, 'footnote_entry')).toEqual(['00000002', '00000001', '00000003']);
    expect(readDocumentFile(file, documentSchema).doc.eq(doc)).toBe(true);
    const written = writeDocumentFile(doc).sections[0]?.content[0]?.content;
    expect(written?.map((each) => each.content?.[0]?.text)).toEqual(['First', 'Second', 'Third']);
  });
});

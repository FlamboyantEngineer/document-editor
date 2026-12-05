import { Fragment, type Node } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { documentSchema, findNode } from '../../../test/document-markup.js';
import type { Fields } from '../../utils/value-guards.js';
import {
  type DocumentFile,
  isDocumentFormatError,
  readDocumentFile,
  writeDocumentFile,
} from '../index.js';
import { joinSectionPages } from '../pagination/page-transform.js';

const FILE: DocumentFile = {
  formatVersion: 1,
  template: { id: 'report', revision: 'r7' },
  sections: [
    {
      name: 'introduction',
      content: [
        {
          type: 'heading',
          attrs: { level: 2, id: 'h1', author: 'u1' },
          content: [{ type: 'text', text: 'Scope' }],
        },
        {
          type: 'paragraph',
          attrs: { id: 'p1', level: 2, style: 'lead' },
          content: [
            { type: 'text', text: 'Bold', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' and cited' },
            {
              type: 'footnote',
              attrs: { id: 'fn1' },
              content: [{ type: 'text', text: 'A note.', marks: [{ type: 'italic' }] }],
            },
            { type: 'math', attrs: { source: 'x^2' } },
            { type: 'variable', attrs: { key: 'document.name' } },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One' }] }],
            },
          ],
        },
      ],
    },
    { name: null, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Free' }] }] },
  ],
};

const part = (index: number, text: string) =>
  documentSchema.node('paragraph', { dataId: 'p9', splitPartIndex: index }, [
    documentSchema.text(text),
  ]);

const cell = (width: number[]) => ({
  type: 'tableCell',
  attrs: { colwidth: width },
  content: [{ type: 'paragraph' }],
});
const read = (file: unknown) => () => readDocumentFile(file, documentSchema).doc;

describe('stored document format', () => {
  it('DOCE-FORMAT-1.1 reads a stored document and writes it back unchanged', () => {
    const doc = readDocumentFile(FILE, documentSchema).doc;
    expect(writeDocumentFile(doc, { template: FILE.template })).toEqual(FILE);
  });

  it('DOCE-TEMPLATES-11.1 keeps the template pin and refuses one that is not an id', () => {
    const doc = readDocumentFile(FILE, documentSchema).doc;
    expect(writeDocumentFile(doc, { template: FILE.template }).template).toEqual({
      id: 'report',
      revision: 'r7',
    });
    expect(writeDocumentFile(doc).template).toBeNull();
    for (const template of ['report', { revision: 'r7' }, { id: 'report', revision: 7 }]) {
      expect(() => readDocumentFile({ ...FILE, template }, documentSchema).doc).toThrow(
        expect.objectContaining({ path: 'template' }),
      );
    }
  });

  it('DOCE-FORMAT-1.1 writes an empty section back empty', () => {
    const file: DocumentFile = {
      formatVersion: 1,
      template: null,
      sections: [
        { name: 'intro', content: [] },
        { name: 'body', content: [{ type: 'paragraph', attrs: { id: '0000abcd' } }] },
      ],
    };
    expect(writeDocumentFile(readDocumentFile(file, documentSchema).doc)).toEqual(file);
  });

  it('DOCE-FORMAT-1.1 keeps the marks of a node that is not text', () => {
    const deletion = { type: 'deletion', attrs: { id: 's1', author: 'u2' } };
    const paragraph = {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Ask ' },
        { type: 'mention', attrs: { person: 'u1', label: 'Ada' }, marks: [deletion] },
        {
          type: 'footnote',
          attrs: { id: 'fn1' },
          content: [{ type: 'text', text: 'Why.' }],
          marks: [deletion],
        },
        { type: 'math', attrs: { source: 'x' }, marks: [{ type: 'bold' }] },
      ],
    };
    const file: DocumentFile = {
      formatVersion: 1,
      template: null,
      sections: [{ name: null, content: [paragraph] }],
    };
    const doc = readDocumentFile(file, documentSchema).doc;
    expect(findNode(doc, 'mention')?.marks.map((mark) => mark.type.name)).toEqual(['deletion']);
    expect(findNode(doc, 'math_inline')?.marks.map((mark) => mark.type.name)).toEqual(['strong']);
    expect(writeDocumentFile(doc)).toEqual(file);
  });

  it('DOCE-FORMAT-1.2 lays each stored section out on one page for the editor', () => {
    const doc = readDocumentFile(FILE, documentSchema).doc;
    const section = doc.firstChild;
    expect(section?.type.name).toBe('page_section');
    expect(section?.attrs.sectionName).toBe('introduction');
    expect(section?.firstChild?.content.content.map((node) => node.type.name)).toEqual([
      'page_header',
      'page_content',
      'page_footnotes',
      'page_footer',
    ]);
    expect(findNode(doc, 'paragraph')?.attrs).toMatchObject({
      dataId: 'p1',
      paragraphLevel: 2,
      className: 'lead',
    });
    expect(findNode(doc, 'footnote_entry')?.textContent).toBe('A note.');
    expect(findNode(doc, 'math_inline')?.textContent).toBe('x^2');
  });

  it('DOCE-FORMAT-1.1 detaches table widths from the input and each written file', () => {
    const widths = [80];
    const file: DocumentFile = {
      formatVersion: 1,
      sections: [
        { content: [{ type: 'table', content: [{ type: 'tableRow', content: [cell(widths)] }] }] },
      ],
    };
    const { doc } = readDocumentFile(file, documentSchema);
    const saved = () =>
      writeDocumentFile(doc).sections[0]?.content[0]?.content?.[1]?.content?.[0]?.attrs?.colwidth;
    widths[0] = 160;
    expect(saved()).toEqual([80]);
    const output = saved();
    if (!Array.isArray(output)) throw new Error('Missing written column widths');
    output[0] = 200;
    expect(saved()).toEqual([80]);
  });

  it('DOCE-FORMAT-1.3 stores content only, without layout attributes or rendered text', () => {
    const { nodes } = documentSchema;
    const create = (name: string, attrs: Fields | null, content?: Node[]) => {
      const type = nodes[name];
      if (!type) throw new Error(name);
      return type.create(attrs, content);
    };
    const paragraph = create('paragraph', { dataId: 'p1', splitPartIndex: 1 }, [
      documentSchema.text('Text'),
    ]);
    const page = create('page', null, [
      create('page_header', { html: '<p>Header</p>', pageNumber: 3 }),
      create('page_content', null, [paragraph]),
      create('page_footnotes', null),
      create('page_footer', null),
    ]);
    const doc = create('doc', null, [
      create('page_section', { sectionName: 'body', sectionCssVars: '--x: 1' }, [page]),
    ]);
    expect(writeDocumentFile(doc).sections).toEqual([
      {
        name: 'body',
        content: [
          { type: 'paragraph', attrs: { id: 'p1' }, content: [{ type: 'text', text: 'Text' }] },
        ],
      },
    ]);
  });

  it('DOCE-FORMAT-1.3 stores a block split across pages as one whole block', () => {
    const doc = readDocumentFile(FILE, documentSchema).doc;
    const section = doc.child(0);
    const page = section.child(0);
    const [header, , footnotes, footer] = page.content.content;
    const onPage = (block: Node) =>
      page.copy(
        Fragment.from([
          header,
          documentSchema.node('page_content', null, [block]),
          footnotes,
          footer,
        ] as Node[]),
      );
    const split = doc.copy(
      Fragment.from(section.copy(Fragment.from([onPage(part(0, 'Run ')), onPage(part(1, 'on'))]))),
    );
    expect(writeDocumentFile(split).sections[0]?.content).toEqual([
      { type: 'paragraph', attrs: { id: 'p9' }, content: [{ type: 'text', text: 'Run on' }] },
    ]);
  });

  it('DOCE-FORMAT-1.3 writes repeated footnote entries as a joined section would', () => {
    const doc = readDocumentFile(FILE, documentSchema).doc;
    const section = doc.child(0);
    const page = section.child(0);
    const notes = page.child(2);
    const stale = notes.child(0).copy(Fragment.from(documentSchema.text('Old copy')));
    const later = page.copy(page.content.replaceChild(2, notes.copy(Fragment.from(stale))));
    const paged = doc.copy(Fragment.from(section.copy(Fragment.from([page, later]))));
    const joined = new Transform(paged);
    joinSectionPages(joined, 0);
    expect(findNode(joined.doc, 'footnote_entry')?.textContent).toBe('A note.');
    expect(writeDocumentFile(paged)).toEqual(writeDocumentFile(joined.doc));
  });

  it('DOCE-FORMAT-1.4 names where a stored document cannot be read', () => {
    expect(read({ ...FILE, formatVersion: 2 })).toThrow('formatVersion: must be 1');
    let failure: unknown;
    try {
      read({ formatVersion: 1, sections: [{ content: [{ type: 'poster' }] }] })();
    } catch (error) {
      failure = error;
    }
    expect(isDocumentFormatError(failure) && failure.path).toBe('sections[0].content[0]');
    expect(
      read({
        formatVersion: 1,
        sections: [{ content: [{ type: 'paragraph', attrs: { size: 3 } }] }],
      }),
    ).toThrow('sections[0].content[0]: unknown attribute size');
    expect(read({ formatVersion: 1, sections: [{ content: [{ type: 'listItem' }] }] })).toThrow(
      'sections[0].content[0]',
    );
  });
});

describe('stored sections', () => {
  const header = { content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Draft' }] }] };
  const file: DocumentFile = {
    formatVersion: 1,
    template: { id: 'report' },
    sections: [
      {
        id: 'section-1',
        name: 'summary',
        editable: false,
        header,
        footer: { inherit: true },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Locked' }] }],
      },
      { id: 'section-2', name: 'body', content: [] },
    ],
  };

  it('DOCE-FORMAT-1.6 keeps a section id, whether it is editable and its own header and footer', () => {
    const doc = readDocumentFile(file, documentSchema).doc;
    expect(doc.firstChild?.attrs).toMatchObject({
      dataId: 'section-1',
      sectionName: 'summary',
      editable: false,
      pageHeader: header,
      pageFooter: { inherit: true },
    });
    expect(writeDocumentFile(doc, { template: { id: 'report' } })).toEqual(file);
  });

  it('DOCE-FORMAT-1.6 keeps a section override whose content explicitly inherits', () => {
    const footer = { content: null, height: '24px' };
    const input = { ...file, sections: [{ name: 'body', content: [], footer }] };
    for (const unknown of ['throw', 'drop', 'keep'] as const) {
      const { doc, problems } = readDocumentFile(input, documentSchema, { unknown });
      expect(problems).toEqual([]);
      expect(writeDocumentFile(doc).sections).toEqual(input.sections);
    }
  });

  it('DOCE-FORMAT-1.6 refuses a section setting of the wrong kind, or leaves it out when lenient', () => {
    const wrong = { formatVersion: 1, sections: [{ editable: 'no', header: [], content: [] }] };
    expect(() => readDocumentFile(wrong, documentSchema).doc).toThrow(
      'sections[0].editable: editable has the wrong kind of value',
    );
    const { doc, problems } = readDocumentFile(wrong, documentSchema, { unknown: 'drop' });
    expect(problems.map((problem) => problem.path)).toEqual([
      'sections[0].editable',
      'sections[0].header',
    ]);
    expect(writeDocumentFile(doc).sections).toEqual([{ name: null, content: [] }]);
  });

  it('DOCE-FORMAT-1.7 keeps the document language and its variables texts beside its sections', () => {
    const stored = {
      formatVersion: 1,
      language: 'en-GB',
      values: { 'document.name': 'Interface notes', 'date.current': '26 November 2026' },
      sections: [{ name: null, content: [] }],
    } as const;
    const { doc } = readDocumentFile(stored, documentSchema);
    expect(doc.attrs).toMatchObject({ language: 'en-GB', values: stored.values });
    expect(writeDocumentFile(doc)).toEqual({ ...stored, template: null });
    // A file stored before them reads with neither, and writes back as it was.
    const older = {
      formatVersion: 1,
      template: null,
      sections: [
        {
          name: null,
          content: [
            { type: 'paragraph', content: [{ type: 'variable', attrs: { key: 'document.name' } }] },
          ],
        },
      ],
    } as const;
    const read = readDocumentFile(older, documentSchema).doc;
    expect(read.attrs).toMatchObject({ language: null, values: null });
    expect(writeDocumentFile(read)).toEqual(older);
    // Unset, both are left out.
    const plain = readDocumentFile(
      { formatVersion: 1, sections: [{ name: null, content: [] }] },
      documentSchema,
    ).doc;
    expect(Object.keys(writeDocumentFile(plain))).toEqual([
      'formatVersion',
      'template',
      'sections',
    ]);
  });

  it('DOCE-FORMAT-1.7 keeps the document direction, left out when unset', () => {
    const stored = {
      formatVersion: 1,
      template: null,
      direction: 'rtl',
      sections: [{ name: null, content: [] }],
    } as const;
    const { doc } = readDocumentFile(stored, documentSchema);
    expect(doc.attrs.direction).toBe('rtl');
    expect(writeDocumentFile(doc)).toEqual(stored);
    const wrong = { ...stored, direction: 'auto' };
    expect(() => readDocumentFile(wrong, documentSchema)).toThrow(
      'direction: direction has the wrong kind of value',
    );
    const lenient = readDocumentFile(wrong, documentSchema, { unknown: 'drop' });
    expect(lenient.problems.map((problem) => problem.path)).toEqual(['direction']);
    expect(lenient.doc.attrs.direction).toBeNull();
    expect(writeDocumentFile(lenient.doc)).not.toHaveProperty('direction');
  });

  it('DOCE-FORMAT-1.7 refuses a language or values of the wrong kind, or leaves them out when lenient', () => {
    const sections = [{ name: null, content: [] }];
    const wrong = { formatVersion: 1, language: 'en_GB!', values: { a: 1 }, sections };
    expect(() => readDocumentFile(wrong, documentSchema)).toThrow(
      'language: language has the wrong kind of value',
    );
    const { doc, problems } = readDocumentFile(wrong, documentSchema, { unknown: 'drop' });
    expect(problems.map((problem) => problem.path)).toEqual(['language', 'values']);
    expect(doc.attrs).toMatchObject({ language: null, values: null });
  });
});

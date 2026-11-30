import { Node } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { node, page, pagesDocument } from '../../test/pages-fixtures.js';
import { STRUCTURE_EDITS } from '../../test/structure-edits.js';
import {
  BASE_TEMPLATE,
  catalogDocument,
  readDocumentFile,
  type StoredNode,
} from '../model/index.js';
import { documentOutline, headingSectionSpan, outlineHeadings } from './outline.js';

const heading = (id: string, level: number, value: string): StoredNode => ({
  type: 'heading',
  attrs: { id, level },
  content: [{ type: 'text', text: value }],
});
const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

describe('outline', () => {
  it('DOCE-OUTLINE-1.1 DOCE-OUTLINE-1.2 lists the headings with the one the selection is under', () => {
    const doc = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              heading('a1a1a1a1', 1, 'Scope'),
              paragraph('First'),
              heading('b2b2b2b2', 2, 'Detail'),
              paragraph('Second'),
            ],
          },
        ],
      },
      documentSchema,
    ).doc;
    let state = EditorState.create({ doc });
    let second = -1;
    doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Second') second = pos;
    });
    state = state.apply(state.tr.setSelection(TextSelection.create(doc, second)));
    const entry = (elementId: string, level: number, text: string, active: boolean) => ({
      elementId,
      level,
      text,
      number: '',
      pos: expect.any(Number),
      active,
      highlight: null,
    });
    expect(documentOutline(state)).toEqual([
      entry('a1a1a1a1', 1, 'Scope', false),
      entry('b2b2b2b2', 2, 'Detail', true),
    ]);
    // DOCE-OUTLINE-1.2: numbered as the template numbers the headings.
    expect(documentOutline(state, BASE_TEMPLATE).map((each) => each.number)).toEqual([
      '1.',
      '1.1.',
    ]);
  });

  it('DOCE-OUTLINE-1.1 DOCE-CONTENTS-1.1 shows the headings the catalog numbers, and no others', () => {
    const set = (value: string, attrs: Record<string, unknown> = {}): StoredNode => ({
      type: 'heading',
      attrs: { level: 1, ...attrs },
      content: [{ type: 'text', text: value }],
    });
    const doc = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              set('Title', { title: true }),
              set('Scope'),
              { type: 'blockquote', content: [set('Quoted')] },
              {
                type: 'bulletList',
                content: [{ type: 'listItem', content: [paragraph('Item'), set('Listed')] }],
              },
              { type: 'script', content: [set('Output')] },
            ],
          },
        ],
      },
      documentSchema,
    ).doc;
    const state = EditorState.create({ doc });
    const catalog = catalogDocument(doc, BASE_TEMPLATE).toc ?? [];
    const outline = documentOutline(state, BASE_TEMPLATE);
    expect(outline.map((each) => [each.text, each.number])).toEqual([
      ['Scope', '1.'],
      ['Output', '2.'],
    ]);
    expect(catalog.map((each) => [each.text, each.number.trim()])).toEqual(
      outline.map((each) => [each.text, each.number]),
    );
  });

  it('DOCE-OUTLINE-1.1 DOCE-OUTLINE-1.3 gives a split heading its full label and span', () => {
    const part = (partIndex: number, text: string) =>
      node('heading', { level: 1, dataId: 'a1a1a1a1', splitPartIndex: partIndex }, [
        documentSchema.text(text),
      ]);
    const next = node('heading', { level: 1, dataId: 'c3c3c3c3' }, [documentSchema.text('Next')]);
    const doc = pagesDocument([
      page([part(0, 'First ')]),
      page([part(1, 'heading'), node('paragraph', null, [documentSchema.text('Body')]), next]),
    ]);
    const outline = documentOutline(EditorState.create({ doc }));
    expect(outline.map((entry) => entry.text)).toEqual(['First heading', 'Next']);
    const [first, second] = outline;
    if (!first || !second) throw new Error('missing headings');
    const span = headingSectionSpan(doc, first.pos - 1);
    expect(span).toEqual({ from: first.pos - 1, to: second.pos - 1 });
  });

  const sectioned = () =>
    readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              heading('a1a1a1a1', 1, 'Scope'),
              paragraph('First'),
              heading('b2b2b2b2', 2, 'Detail'),
              paragraph('Second'),
            ],
          },
          {
            name: 'appendix',
            content: [paragraph('Carried'), heading('c3c3c3c3', 1, 'Annex'), paragraph('Last')],
          },
        ],
      },
      documentSchema,
    ).doc;

  it('DOCE-OUTLINE-1.3 spans a heading to the next heading of its level or above', () => {
    const doc = sectioned();
    const at = (text: string) => {
      let found = -1;
      doc.descendants((node, pos) => {
        if (found < 0 && node.isTextblock && node.textContent === text) found = pos;
        return found < 0;
      });
      return found;
    };
    const textIn = (span: { from: number; to: number } | null) =>
      span ? doc.textBetween(span.from, span.to, '|') : null;
    expect(textIn(headingSectionSpan(doc, at('Scope')))).toBe('Scope|First|Detail|Second|Carried');
    expect(textIn(headingSectionSpan(doc, at('Detail')))).toBe('Detail|Second|Carried');
    expect(textIn(headingSectionSpan(doc, at('Annex')))).toBe('Annex|Last');
    expect(headingSectionSpan(doc, at('First'))).toBeNull();
  });

  it('DOCE-OUTLINE-1.3 includes trailing paragraphs in the last heading’s span in an unsectioned document', () => {
    const doc = node('doc', null, [
      node('heading', { level: 1 }, [documentSchema.text('Title')]),
      node('paragraph', null, [documentSchema.text('Last paragraph')]),
    ]);
    expect(headingSectionSpan(doc, 0)).toEqual({ from: 0, to: doc.content.size });
    expect(headingSectionSpan(doc, doc.content.size + 1)).toBeNull();
  });

  it('DOCE-OUTLINE-1.4 gives each heading the highlight it is under', () => {
    const state = EditorState.create({ doc: sectioned() });
    const highlights = new Map([['a1a1a1a1', 'in-review']]);
    expect(documentOutline(state, undefined, { highlights }).map((each) => each.highlight)).toEqual(
      ['in-review', 'in-review', null],
    );
  });
});

// A document of many paragraphs under a few headings, and the same with one letter typed.
function manyBlocks() {
  const content: StoredNode[] = [];
  for (let index = 0; index < 50; index += 1) {
    content.push(
      heading(`h${String(index).padStart(7, '0')}`, 1 + (index % 2), `Part ${String(index)}`),
    );
    for (let line = 0; line < 4; line += 1)
      content.push(paragraph(`Line ${String(line)} of ${String(index)}`));
  }
  const { doc } = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  );
  const state = EditorState.create({ doc });
  const typed = state.apply(state.tr.insertText('x', 30)).doc;
  return { doc, typed };
}

describe('outline headings kept by block', () => {
  it('DOCE-OUTLINE-1.5 reads one block for a letter typed, without an editor state', () => {
    const { doc, typed } = manyBlocks();
    expect(outlineHeadings(doc, BASE_TEMPLATE)).toHaveLength(50);
    const walked = vi.spyOn(Node.prototype, 'forEach');
    const looked = vi.spyOn(WeakMap.prototype, 'get');
    const create = vi.spyOn(EditorState, 'create');
    const again = outlineHeadings(typed, BASE_TEMPLATE);
    // The document's sections are listed, and none of its 200 paragraphs is looked up: the one typed
    // in is only seen to be no heading, and each heading's text is the one kept for it.
    expect(walked.mock.contexts.map((node) => (node as Node).type.name)).toEqual(['doc']);
    const blocks = looked.mock.calls
      .map(([key]) => key)
      .filter((key): key is Node => key instanceof Node && key.type.name === 'paragraph');
    expect(blocks).toEqual([]);
    expect(create).not.toHaveBeenCalled();
    walked.mockRestore();
    looked.mockRestore();
    create.mockRestore();
    expect(again.map((entry) => entry.number)).toEqual(
      documentOutline(EditorState.create({ doc: typed }), BASE_TEMPLATE).map(
        (entry) => entry.number,
      ),
    );
    expect(again[0]?.number).not.toBe('');
  });
});

describe('outline numbers kept by template', () => {
  it('DOCE-OUTLINE-1.5 numbers again when a level, a numbered flag or a section changes', () => {
    const read = (sections: StoredNode[][]) =>
      readDocumentFile(
        { formatVersion: 1, sections: sections.map((content) => ({ name: null, content })) },
        documentSchema,
      ).doc;
    const unnumbered: StoredNode = {
      type: 'heading',
      attrs: { id: 'b2b2b2b2', level: 1, numbered: false },
      content: [{ type: 'text', text: 'Two' }],
    };
    const one = heading('a1a1a1a1', 1, 'One');
    const three = heading('c3c3c3c3', 1, 'Three');
    const documents = [
      read([[one, heading('b2b2b2b2', 1, 'Two'), three]]),
      read([[one, heading('b2b2b2b2', 2, 'Two'), three]]),
      read([[one, unnumbered, three]]),
      read([[one, heading('b2b2b2b2', 1, 'Two')], [three]]),
    ];
    const seen = new Set<string>();
    for (const doc of documents) {
      const expected = (catalogDocument(doc, BASE_TEMPLATE).toc ?? []).map((entry) =>
        entry.number.trim(),
      );
      const numbers = outlineHeadings(doc, BASE_TEMPLATE).map((entry) => entry.number);
      expect(numbers).toEqual(expected);
      seen.add(numbers.join(' '));
    }
    // Each change gave other numbers, so none was read from the one kept before it.
    expect(seen.size).toBeGreaterThanOrEqual(3);
  });
});

describe('outline headings from the version before', () => {
  it('DOCE-OUTLINE-1.5 finds the headings a whole reading finds, through text and structure edits', () => {
    const { doc } = manyBlocks();
    let state = EditorState.create({ doc });
    // The headings as the template's catalog finds them: where each is, and its number.
    const catalogued = (at: Node) =>
      (catalogDocument(at, BASE_TEMPLATE).toc ?? []).map((entry) => [
        entry.pos + 1,
        entry.number.trim(),
      ]);
    const outlined = (at: Node) =>
      outlineHeadings(at, BASE_TEMPLATE).map((entry) => [entry.pos, entry.number]);
    const texts = (at: Node) => outlineHeadings(at, BASE_TEMPLATE).map((entry) => entry.text);
    expect(outlined(state.doc)).toEqual(catalogued(state.doc));
    const headingAt = (index: number) => {
      let found = 0;
      let seen = 0;
      state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading' && seen++ === index) found = pos;
        return !node.isTextblock;
      });
      return found;
    };
    const fresh = (text: string) =>
      documentSchema.node('heading', { dataId: 'n0n0n0n0', level: 1 }, documentSchema.text(text));
    const edits = [
      () => state.tr.insertText('x', headingAt(3) + 2),
      () => state.tr.insertText('y', headingAt(10) - 3),
      () => state.tr.insert(headingAt(20), fresh('Added')),
      () => state.tr.delete(headingAt(5), headingAt(7)),
      () => state.tr.setNodeMarkup(headingAt(2), undefined, { dataId: 'h0000002', level: 2 }),
      () => state.tr.delete(headingAt(1) - 3, headingAt(1) + 3),
    ];
    // Each state is read from the one before it, so every edit takes the kept headings across.
    for (const edit of edits) {
      state = state.apply(edit());
      expect(outlined(state.doc)).toEqual(catalogued(state.doc));
    }
    for (const edit of STRUCTURE_EDITS) {
      state = state.apply(edit(state));
      expect(outlined(state.doc)).toEqual(catalogued(state.doc));
    }
    // A fresh copy, which shares no node with any document before, gives the same headings.
    const copy = Node.fromJSON(documentSchema, state.doc.toJSON());
    expect(outlineHeadings(state.doc, BASE_TEMPLATE)).toEqual(outlineHeadings(copy, BASE_TEMPLATE));
    expect(texts(state.doc)).toContain('Added');
    expect(texts(state.doc).some((text) => text.includes('x'))).toBe(true);
  });
});

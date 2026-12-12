import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { Transform } from 'prosemirror-transform';
import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { reservedPage } from '../layout-engine/blocks/contents.js';
import {
  BASE_TEMPLATE,
  joinFragments,
  readDocumentFile,
  setPageRegions,
  type StoredNode,
} from '../model/index.js';
import { createLayoutMemory, layoutDocument, type SectionReport } from './layout-document.js';
import { createPagesTextEngine } from './text-engine.js';
import type { PagesTextEngine } from './text-engine-types.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const heading = (value: string): StoredNode => ({
  type: 'heading',
  attrs: { level: 1 },
  content: [text(value)],
});

// A list of contents, then for each of `count` headings the heading and `breaks` page breaks, so
// that each heading takes that many pages.
function documentOf(count: number, breaks = 1): ProseMirrorNode {
  const content: StoredNode[] = [{ type: 'contents', attrs: { id: 'list' } }];
  for (let index = 0; index < count; index += 1) {
    content.push(heading(`Part ${String(index + 1)}`));
    for (let page = 0; page < breaks; page += 1) content.push({ type: 'pageBreak' });
  }
  const { doc } = readDocumentFile({ formatVersion: 1, sections: [{ content }] }, documentSchema);
  return setPageRegions(new Transform(doc), BASE_TEMPLATE).doc;
}

// The first node of a type in a document, and where it is.
function find(doc: ProseMirrorNode, type: string) {
  let found: { node: ProseMirrorNode; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === type) found = { node, pos };
    return !found;
  });
  return found as { node: ProseMirrorNode; pos: number } | null;
}

function engineOf(): PagesTextEngine {
  return createPagesTextEngine({
    template: BASE_TEMPLATE,
  });
}

// The pages a state of a document is laid out on, by the blocks each holds, and the digits the
// list's page boxes kept room for.
function pagesOf(state: EditorState, engine: PagesTextEngine, reasons: string[] = []) {
  const pages = layoutDocument(state, {
    pageHeight: 2000,
    engine,
    onUnsettled: (reason) => reasons.push(reason),
  });
  const shape = pages.map((section) =>
    section.map((page) =>
      page.map((node) => `${node.type.name}:${String(node.attrs.entryStart ?? '')}`),
    ),
  );
  return { shape, count: pages.flat().length, digits: engine.pageDigits(pages.flat().length) };
}

beforeEach(() => {
  installFakeCanvas();
});

// The list fills pages of its own, and its last row reads a page past 999.
const holdsHeading = (page: string[]) => page.includes('heading:');

const measure = (laid: PagesTextEngine, value: EditorState, memory = createLayoutMemory()) => {
  const sections: SectionReport[] = [];
  const pages = layoutDocument(value, {
    pageHeight: 160,
    engine: laid,
    memory,
    onSection: (section) => sections.push(section),
  });
  return {
    height: sections[0]?.heights[0],
    pages: pages[0]?.map((p) => p.map((node) => node.type.name)),
  };
};

describe('the page boxes of a list of contents', () => {
  it('DOCE-CONTENTS-2.2 DOCE-PAGINATION-10.11 lets later entries flow past an oversized contents row', () => {
    const content: StoredNode[] = [
      { type: 'paragraph', content: [text('Intro')] },
      { type: 'contents', attrs: { id: 'list' } },
      heading('An unusually long heading '.repeat(60)),
      heading('Second'),
      heading('Third'),
    ];
    const { doc } = readDocumentFile({ formatVersion: 1, sections: [{ content }] }, documentSchema);
    const engine = engineOf();
    try {
      const [pages] = layoutDocument(EditorState.create({ doc }), { pageHeight: 120, engine });
      const parts = pages?.flat().filter((node) => node.type.name === 'toc_block') ?? [];
      expect(pages?.[0]?.map((node) => node.type.name)).toEqual(['paragraph']);
      expect(parts.map((part) => part.attrs)).toMatchObject([
        { entryStart: 0, entryEnd: 1, showTitle: true },
        { entryStart: 1, entryEnd: null, showTitle: false },
      ]);
      expect(joinFragments(parts)).toEqual([find(doc, 'toc_block')?.node]);
    } finally {
      engine.destroy();
    }
  });

  it('DOCE-PAGINATION-10.11 keeps room for three digits, whatever the pages read', () => {
    const engine = engineOf();
    const doc = documentOf(3);
    engine.number(doc);
    const contents = find(doc, 'toc_block')?.node;
    if (!contents) throw new Error('no list');
    const block = engine.measureBlock(contents, null);
    expect(block?.measurement).toMatchObject({ rows: [{}, {}, {}] });
    const drawn = engine.contentsDrawn(contents, null);
    expect(reservedPage(3)).toBe('000');
    expect(drawn?.rows).toEqual([[0], [0], [0]]);
    // The title is drawn on the engine's lines too.
    expect(drawn?.title).toEqual([0]);
    const three = drawn?.pageWidths[0] ?? 0;
    expect(three).toBeGreaterThan(0);
    engine.pageDigits(1000);
    expect(engine.contentsDrawn(contents, null)?.pageWidths[0]).toBeCloseTo((three * 4) / 3, 1);
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.15 remeasures a container holding a contents list after a heading edit', () => {
    const list: StoredNode = { type: 'contents', attrs: { kind: 'toc' } };
    const { doc } = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            content: [
              { type: 'blockquote', content: [list] },
              { type: 'paragraph', content: [text('Following')] },
            ],
          },
          { content: [heading('First')] },
        ],
      },
      documentSchema,
    );
    const state = EditorState.create({ doc });
    const part = find(doc, 'heading');
    if (!part) throw new Error('no heading');
    const changed = state.apply(
      state.tr.insertText('rest of the heading '.repeat(48), part.pos + 1),
    );
    const engine = engineOf();
    const cold = engineOf();
    try {
      const memory = createLayoutMemory();
      const before = measure(engine, state, memory);
      const fresh = measure(cold, changed);
      expect(fresh.height).toBeGreaterThan(before.height ?? 0);
      expect(fresh.pages).not.toEqual(before.pages);
      expect(measure(engine, changed, memory)).toEqual(fresh);
    } finally {
      cold.destroy();
      engine.destroy();
    }
  });

  it('DOCE-PAGINATION-11.10 remeasures a header’s contents list after a heading edit', () => {
    const doc = documentOf(1);
    const current = find(doc, 'heading');
    if (!current) throw new Error('no heading');
    const changed = new Transform(doc).insert(
      current.pos + 1,
      documentSchema.text('long heading '.repeat(72)),
    ).doc;
    const header = documentSchema.node('page_header', null, documentSchema.node('toc_block'));
    const engine = engineOf();
    const fresh = engineOf();
    const height = (pages: PagesTextEngine, updated: ProseMirrorNode) => {
      pages.number(updated);
      return pages.measureRegion(header, null, new Map())?.height ?? 0;
    };
    try {
      const before = height(engine, doc);
      const after = height(fresh, changed);
      expect(after).toBeGreaterThan(before);
      expect(height(engine, changed)).toBe(after);
    } finally {
      engine.destroy();
      fresh.destroy();
    }
  });

  it('DOCE-PAGINATION-10.11 settles past page 999 the same from a fresh load and after edits', () => {
    // Four pages a heading: the list still fills pages of its own and its last rows read past
    // page 999, with a quarter of the rows to lay out each time.
    const doc = documentOf(252, 4);
    const state = EditorState.create({ doc });
    const engine = engineOf();
    const reasons: string[] = [];
    const first = pagesOf(state, engine, reasons);
    expect(first.count).toBeGreaterThanOrEqual(1000);
    const flat = first.shape.flat();
    expect(flat.findIndex(holdsHeading)).toBeGreaterThan(1);
    expect(flat.findLastIndex(holdsHeading)).toBeGreaterThanOrEqual(999);
    // No page number is wider than the box its row kept room for.
    expect(String(first.count).length).toBeLessThanOrEqual(first.digits);
    expect(first.digits).toBe(4);
    expect(reasons).toEqual([]);
    // Laid out again, and after an edit taken back, the pages are the same.
    expect(pagesOf(state, engine).shape).toEqual(first.shape);
    const part = find(state.doc, 'heading');
    if (!part) throw new Error('no heading');
    pagesOf(state.apply(state.tr.insertText(' and more words', part.pos + 1)), engine);
    expect(pagesOf(EditorState.create({ doc }), engine).shape).toEqual(first.shape);
    const fresh = engineOf();
    expect(pagesOf(state, fresh).shape).toEqual(first.shape);
    fresh.destroy();
    engine.destroy();
  });
});

// The template variables of the pages' body text under the text layout engine (DOCE-PAGINATION-11.13).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { Transform } from 'prosemirror-transform';
import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { footnoteState, paragraph } from '../../test/footnote-fixtures.js';
import {
  BASE_TEMPLATE,
  readDocumentFile,
  setPageRegions,
  type StoredNode,
} from '../model/index.js';
import { hasBodyPageVariable } from './body-variables.js';
import { layoutDocument } from './layout-document.js';
import { createPagesTextEngine } from './text-engine.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const variable = (key: string): StoredNode => ({ type: 'variable', attrs: { key } });

// A document of a paragraph with a title and the page count, then `breaks` empty pages.
function documentOf(breaks = 0, footer = false): ProseMirrorNode {
  const line = [text('Title: '), variable('document.title'), text(' of '), variable('page.total')];
  const content: StoredNode[] = [{ type: 'paragraph', content: footer ? [text('Body')] : line }];
  for (let index = 0; index < breaks; index += 1) content.push({ type: 'pageBreak' });
  const { doc } = readDocumentFile({ formatVersion: 1, sections: [{ content }] }, documentSchema);
  return setPageRegions(new Transform(doc), BASE_TEMPLATE).doc;
}

// The document's first body paragraph.
function paragraphOf(doc: ProseMirrorNode): ProseMirrorNode {
  let found: ProseMirrorNode | null = null;
  doc.descendants((node) => {
    if (!found && node.type.name === 'paragraph') found = node;
    return !found;
  });
  if (!found) throw new Error('no paragraph');
  return found;
}

function engineOf() {
  return createPagesTextEngine({
    template: BASE_TEMPLATE,
  });
}

// A document storing a title's text (DOCE-FORMAT-1.7).
const titled = (doc: ProseMirrorNode, title: string) =>
  new Transform(doc).setDocAttribute('values', { 'document.title': title }).doc;

beforeEach(() => {
  installFakeCanvas();
});

describe('the template variables of the body text', () => {
  it('DOCE-PAGINATION-11.13 lays a body variable out as the text the document stores', () => {
    const engine = engineOf();
    const doc = documentOf();
    const paragraph = paragraphOf(doc);
    engine.number(titled(doc, 'Notes'));
    const short = engine.measureBlock(paragraph, null);
    expect(short).not.toBeNull();
    expect(engine.measureBlock(paragraph, null)).toBe(short);
    expect(engine.stats().refused).toBe(0);
    // Another stored text lays the same block out again, here on more lines.
    engine.number(titled(doc, 'a much longer title '.repeat(12).trim()));
    const long = engine.measureBlock(paragraph, null);
    expect(long).not.toBe(short);
    expect(long?.height).toBeGreaterThan(short?.height ?? 0);
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.13 reserves four digits and grows the box when the count needs more', () => {
    const engine = engineOf();
    const paragraph = paragraphOf(documentOf());
    const width = () => engine.lines(paragraph, { scope: null })?.reserved?.[0]?.width ?? 0;
    const four = width();
    expect(four).toBeGreaterThan(0);
    expect(engine.lines(paragraph, { scope: null })?.reserved).toHaveLength(1);
    engine.pageDigits(1000);
    expect(width()).toBe(four);
    engine.pageDigits(10_000);
    expect(width()).toBeCloseTo((four * 5) / 4, 1);
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.13 finds a page variable in the body text, not in a header or footer', () => {
    expect(hasBodyPageVariable(documentOf())).toBe(true);
    const doc = documentOf(0, true);
    expect(hasBodyPageVariable(doc)).toBe(false);
  });

  it('DOCE-PAGINATION-11.13 settles the page variables past page 9999 as a list of contents does', () => {
    const doc = documentOf(10_000);
    const state = EditorState.create({ doc });
    const engine = engineOf();
    const reasons: string[] = [];
    const pages = layoutDocument(state, {
      pageHeight: 2000,
      engine,
      onUnsettled: (reason) => reasons.push(reason),
    });
    expect(pages.flat().length).toBeGreaterThanOrEqual(10_000);
    expect(reasons).toEqual([]);
    // The layout kept room for five digits.
    const fresh = engineOf();
    fresh.pageDigits(10_000);
    const paragraph = paragraphOf(state.doc);
    const box = (each: typeof engine) => each.lines(paragraph, { scope: null })?.reserved?.[0];
    expect(box(engine)).toEqual(box(fresh));
    fresh.destroy();
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.13 settles the digits when only a footnote shows the page count', () => {
    const breaks = Array.from({ length: 10_000 }, (): StoredNode => ({ type: 'pageBreak' }));
    const state = footnoteState([
      paragraph(text('Body'), {
        type: 'footnote',
        attrs: { id: 'n1' },
        content: [variable('page.total')],
      }),
      ...breaks,
    ]);
    const area = state.doc.child(0).child(0).child(2);
    const engine = engineOf();
    const width = () =>
      engine.regionLines(area, null).get(area.child(0))?.reserved?.[0]?.width ?? 0;
    try {
      engine.number(state.doc);
      const four = width();
      expect(four).toBeGreaterThan(0);
      const pages = layoutDocument(state, { pageHeight: 2000, engine });
      expect(pages.flat().length).toBeGreaterThanOrEqual(10_000);
      expect(width()).toBeCloseTo((four * 5) / 4, 1);
    } finally {
      engine.destroy();
    }
  });
});

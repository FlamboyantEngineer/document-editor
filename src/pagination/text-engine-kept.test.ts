import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { Transform } from 'prosemirror-transform';
import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { linkedCodeFigure } from '../layout-engine/blocks/linked-code.js';
import type { SuggestionMarkup } from '../layout-engine/hidden-suggestions.js';
import {
  BASE_TEMPLATE,
  readDocumentFile,
  setPageRegions,
  type StoredNode,
} from '../model/index.js';
import { sectionScope } from '../model/pagination/document-pages.js';
import type { SizeInput } from '../model/pagination/page-layout.js';
import { createLayoutMemory, layoutDocument } from './layout-document.js';
import { createPagesTextEngine } from './text-engine.js';
import type { PagesTextEngine } from './text-engine-types.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (value: string): StoredNode => ({ type: 'paragraph', content: [text(value)] });
const heading = (value: string): StoredNode => ({
  type: 'heading',
  attrs: { level: 1 },
  content: [text(value)],
});

beforeEach(() => {
  installFakeCanvas();
});

// A state of sections, each a heading and paragraphs, with the template's page regions.
function sectionsState(sections: StoredNode[][]): EditorState {
  const { doc } = readDocumentFile(
    { formatVersion: 1, sections: sections.map((content) => ({ content })) },
    documentSchema,
  );
  return EditorState.create({ doc: setPageRegions(new Transform(doc), BASE_TEMPLATE).doc });
}

const section = (name: string, paragraphs: number): StoredNode[] => [
  heading(name),
  ...Array.from({ length: paragraphs }, (_, index) =>
    paragraph(`${name} paragraph ${String(index)} with a few words in it`),
  ),
];

// Each section's page content node, in order.
function contentsOf(doc: ProseMirrorNode): ProseMirrorNode[] {
  const found: ProseMirrorNode[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'page_content') found.push(node);
    return node.type.name !== 'page_content';
  });
  return found;
}

// The start of the first paragraph in a section.
function paragraphIn(doc: ProseMirrorNode, index: number): number {
  let seen = -1;
  let found = -1;
  doc.descendants((node, pos) => {
    if (node.type.name === 'page_content') seen += 1;
    if (found < 0 && seen === index && node.type.name === 'paragraph') found = pos + 1;
    return found < 0;
  });
  return found;
}

// An engine whose section contents are recorded with the blocks each gave.
function recordingEngine() {
  const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
  const given = new Map<ProseMirrorNode, readonly unknown[]>();
  const measureContent = engine.measureContent.bind(engine);
  const recorded: PagesTextEngine = Object.assign(engine, {
    measureContent: (...args: Parameters<PagesTextEngine['measureContent']>) => {
      const blocks = measureContent(...args);
      given.set(args[0], blocks);
      return blocks;
    },
  });
  return { engine: recorded, given };
}

const heights = (pages: ReturnType<typeof layoutDocument>) =>
  pages.map((sectionPages) => sectionPages.map((page) => page.length));

const size = (input: SizeInput) => ({ height: input.markup === 'all' ? 20 : 200 });

describe('the blocks of a section kept by its content', () => {
  it('DOCE-PAGINATION-11.15 walks only the typed section’s blocks again for a letter typed', () => {
    let state = sectionsState([section('One', 40), section('Two', 40), section('Three', 40)]);
    const { engine, given } = recordingEngine();
    const memory = createLayoutMemory();
    layoutDocument(state, { pageHeight: 900, engine, memory });
    const before = contentsOf(state.doc).map((content) => given.get(content));
    state = state.apply(state.tr.insertText('x', paragraphIn(state.doc, 1) + 2));
    layoutDocument(state, { pageHeight: 900, engine, memory });
    const after = contentsOf(state.doc).map((content) => given.get(content));
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(after[2]).toBe(before[2]);
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.15 lays the other sections out with their new numbers after a structural edit', () => {
    let state = sectionsState([section('One', 5), section('Two', 5)]);
    const { engine, given } = recordingEngine();
    const memory = createLayoutMemory();
    layoutDocument(state, { pageHeight: 900, engine, memory });
    const [, second] = contentsOf(state.doc);
    const kept = second ? given.get(second) : undefined;
    expect(kept).toBeDefined();
    // A heading added in the first section renumbers the second's.
    const at = paragraphIn(state.doc, 0) - 1;
    state = state.apply(
      state.tr.insert(at, documentSchema.node('heading', { level: 1 }, documentSchema.text('New'))),
    );
    const pages = layoutDocument(state, { pageHeight: 900, engine, memory });
    const [, secondAfter] = contentsOf(state.doc);
    expect(secondAfter).toBe(second);
    expect(secondAfter ? given.get(secondAfter) : undefined).not.toBe(kept);
    const fresh = createPagesTextEngine({ template: BASE_TEMPLATE });
    expect(heights(pages)).toEqual(
      heights(layoutDocument(state, { pageHeight: 900, engine: fresh })),
    );
    fresh.destroy();
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.15 keeps no section holding a list of contents, which reads the whole document', () => {
    let state = sectionsState([
      [{ type: 'contents', attrs: { kind: 'toc' } }, ...section('One', 3)],
      section('Two', 3),
    ]);
    const { engine, given } = recordingEngine();
    layoutDocument(state, { pageHeight: 900, engine });
    const [first] = contentsOf(state.doc);
    const listed = first ? given.get(first) : undefined;
    expect(listed).toBeDefined();
    // Text typed in the second section's heading changes the first section's list.
    let headingAt = -1;
    let headings = 0;
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading' && (headings += 1) === 2) headingAt = pos + 1;
      return headingAt < 0;
    });
    state = state.apply(state.tr.insertText('Renamed ', headingAt));
    layoutDocument(state, { pageHeight: 900, engine });
    expect(contentsOf(state.doc)[0]).toBe(first);
    expect(first ? given.get(first) : undefined).not.toBe(listed);
    engine.destroy();
  });
  it('DOCE-PAGINATION-11.15 lays a section out again in another markup once the rules size a block it holds', () => {
    const state = sectionsState([
      [{ type: 'blockquote', content: [paragraph('A quoted paragraph')] }, ...section('One', 2)],
    ]);
    let markup: SuggestionMarkup = 'all';
    let sized = false;
    const engine = createPagesTextEngine({
      template: BASE_TEMPLATE,
      markup: () => markup,
      layoutRules: () => (sized ? { blockquote: { size } } : undefined),
    });
    const [content] = contentsOf(state.doc);
    const quoteHeight = () => (content ? engine.measureContent(content, null)[0]?.height : 0);
    expect(quoteHeight()).not.toBe(20);
    sized = true;
    expect(quoteHeight()).toBe(20);
    markup = 'final';
    expect(quoteHeight()).toBe(200);
    engine.destroy();
  });
});

// A small seeded generator, so a failing case can be run again.
function random(seed: number) {
  let value = seed;
  return () => {
    value = (value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return value / 2_147_483_648;
  };
}

const deleted = (value: string): StoredNode => ({
  type: 'text',
  text: value,
  marks: [{ type: 'deletion', attrs: { id: 's1', author: 'p-01' } }],
});
const noted = (id: string): StoredNode => ({
  type: 'footnote',
  attrs: { id },
  content: [text(`Note ${id}`)],
});
const body = (name: string): StoredNode[] =>
  Array.from({ length: 12 }, (_, index): StoredNode => {
    if (index % 5 === 0) return heading(`${name} heading ${String(index)}`);
    const words = text(`${name} paragraph ${String(index)} with a few words in it `);
    if (index % 4 === 1) return { type: 'paragraph', content: [words, noted(`${name}${index}`)] };
    if (index % 4 === 3) return { type: 'paragraph', content: [words, deleted('gone ')] };
    return { type: 'paragraph', content: [words] };
  });

// Two named sections of headings and paragraphs, some holding a footnote or a suggestion.
function mixedState(): EditorState {
  const { doc } = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        { name: 'One', content: body('One') },
        { name: 'Two', content: body('Two') },
      ],
    },
    documentSchema,
  );
  return EditorState.create({ doc: setPageRegions(new Transform(doc), BASE_TEMPLATE).doc });
}

// The positions of the nodes of a type, in order.
function positionsOf(doc: ProseMirrorNode, name: string): number[] {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === name) found.push(pos);
  });
  return found;
}

// One random edit: a letter typed, a heading inserted, a footnote marker added, a section renamed
// or the markup switched.
function randomEdit(state: EditorState, next: () => number, markup: { value: SuggestionMarkup }) {
  const pick = <T>(items: readonly T[]): T =>
    expectPresent(items[Math.floor(next() * items.length)]);
  const kind = Math.floor(next() * 5);
  const paragraphs = positionsOf(state.doc, 'paragraph');
  const at = pick(paragraphs) + 1;
  if (kind === 0) return state.apply(state.tr.insertText('x', at));
  if (kind === 1)
    return state.apply(
      state.tr.insert(
        at - 1,
        documentSchema.node('heading', { level: 1 }, documentSchema.text('H')),
      ),
    );
  if (kind === 2) {
    const marker = documentSchema.node('footnote_reference', { footnoteId: `n${String(next())}` });
    return state.apply(state.tr.insert(at, marker));
  }
  if (kind === 3) {
    const section = pick(positionsOf(state.doc, 'page_section'));
    const name = state.doc.nodeAt(section)?.attrs.sectionName === 'One' ? 'Two' : 'One';
    return state.apply(state.tr.setNodeAttribute(section, 'sectionName', name));
  }
  markup.value = markup.value === 'all' ? 'final' : 'all';
  return state;
}

describe('the blocks kept without their keys', () => {
  it('DOCE-PAGINATION-11.15 gives each block the one its full key gives, after random edits', () => {
    let state = mixedState();
    const markup = { value: 'all' as SuggestionMarkup };
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE, markup: () => markup.value });
    const memory = createLayoutMemory();
    const next = random(7);
    for (let edit = 0; edit < 60; edit += 1) {
      state = randomEdit(state, next, markup);
      layoutDocument(state, { pageHeight: 300, engine, memory });
      state.doc.forEach((section) => {
        const scope = sectionScope(section);
        section.descendants((content) => {
          if (content.type.name !== 'page_content') return true;
          const blocks = engine.measureContent(content, scope);
          content.forEach((node, _, index) => {
            expect(engine.measureBlock(node, scope)).toBe(blocks[index]);
          });
          return false;
        });
      });
    }
    engine.destroy();
  });

  it('DOCE-PAGINATION-5.5 gives the metrics of the pages a layout reuses as a fresh layout does', () => {
    let state = mixedState();
    const markup = { value: 'all' as SuggestionMarkup };
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE, markup: () => markup.value });
    const memory = createLayoutMemory();
    const next = random(11);
    for (let edit = 0; edit < 30; edit += 1) {
      state = randomEdit(state, next, markup);
      const kept: unknown[] = [];
      layoutDocument(state, { pageHeight: 300, engine, memory, onPage: (page) => kept.push(page) });
      const fresh = createPagesTextEngine({ template: BASE_TEMPLATE, markup: () => markup.value });
      const laid: unknown[] = [];
      layoutDocument(state, { pageHeight: 300, engine: fresh, onPage: (page) => laid.push(page) });
      fresh.destroy();
      expect(kept).toEqual(laid);
    }
    engine.destroy();
  });
});

// A copy of a node: equal to it, another object, as the pages' copy of a typed paragraph is.
const twinOf = (node: ProseMirrorNode) => documentSchema.nodeFromJSON(node.toJSON());

const firstParagraph = (doc: ProseMirrorNode) => {
  const at = positionsOf(doc, 'paragraph')[0] ?? 0;
  return expectPresent(doc.nodeAt(at));
};

describe('a typed paragraph laid out once', () => {
  it('DOCE-PAGINATION-11.16 keeps a linked excerpt’s gutter and an editable copy’s caret row separate', () => {
    const code = 'line\n';
    const editable = documentSchema.node('code_block', null, documentSchema.text(code));
    const linked = (digits: number) => {
      const owner = documentSchema.node('linked_code_block', { code, codeGutterDigits: digits });
      return expectPresent(linkedCodeFigure(owner)?.code);
    };
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE, codeLineNumbers: 'linked' });
    const draw = (block: ProseMirrorNode) => engine.lines(block, { scope: null });
    expect(draw(editable)).toMatchObject({ height: 28 });
    expect(draw(linked(3))).toMatchObject({ height: 14, inset: 29 });
    expect(draw(linked(4))).toMatchObject({ height: 14, inset: 34 });
    expect(draw(twinOf(editable))).toMatchObject({ height: 28 });
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.16 measures a paragraph from the lines drawn for an equal one', () => {
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const node = firstParagraph(sectionsState([section('One', 1)]).doc);
    const drawn = engine.lines(twinOf(node), { scope: null });
    const { measurement } = engine.measureBlock(node, null);
    expect(measurement?.kind === 'text' && measurement.lines?.lines).toBe(drawn?.lines);
    // Drawn again from the node measured, the lines are those it was measured with.
    expect(engine.lines(node, { scope: null })?.lines).toBe(drawn?.lines);
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.16 gives an equal paragraph the lines a fresh engine gives it', () => {
    const markup = { value: 'all' as SuggestionMarkup };
    const options = { template: BASE_TEMPLATE, markup: () => markup.value };
    const engine = createPagesTextEngine(options);
    const next = random(5);
    const words = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta'];
    for (let round = 0; round < 80; round += 1) {
      const pieces = Array.from({ length: 4 + Math.floor(next() * 30) }, () => {
        const word = `${words[Math.floor(next() * words.length)] ?? 'a'} `;
        const mark = Math.floor(next() * 4);
        if (mark === 0) return deleted(word);
        if (mark === 1) return { ...text(word), marks: [{ type: 'strong' }] };
        return text(word);
      });
      const kind = next() < 0.3 ? heading('') : paragraph('');
      const stored = { ...kind, content: pieces };
      const node = firstOf(stored);
      const scope = next() < 0.5 ? null : 'One';
      const prefix = kind.type === 'heading' && next() < 0.5 ? '1.2 ' : undefined;
      engine.lines(twinOf(node), { scope, prefix });
      // The markup may change between drawing the copy and measuring the node.
      if (next() < 0.3) markup.value = markup.value === 'all' ? 'final' : 'all';
      const fresh = createPagesTextEngine(options);
      expect(laidOf(engine, node, scope)).toEqual(laidOf(fresh, node, scope));
      expect(engine.lines(node, { scope, prefix })).toEqual(fresh.lines(node, { scope, prefix }));
      fresh.destroy();
    }
    engine.destroy();
  });
});

// A block's height, margins and line table as an engine measures it.
function laidOf(engine: PagesTextEngine, node: ProseMirrorNode, scope: string | null) {
  const { height, marginTop, marginBottom, measurement } = engine.measureBlock(node, scope);
  const lines = measurement?.kind === 'text' ? measurement.lines : undefined;
  return { height, marginTop, marginBottom, lines };
}

// The first block of a section holding one stored block.
function firstOf(stored: StoredNode): ProseMirrorNode {
  const [content] = contentsOf(sectionsState([[stored]]).doc);
  return expectPresent(content?.firstChild);
}

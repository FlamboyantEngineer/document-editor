import { Node, type Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import {
  blockBuilders,
  standInBlockLayout,
  standInTextLayout,
} from '../../test/layout-engine-fixtures.js';
import type { BlockGeometry, BlockTextLayout } from '../layout-engine/blocks/types.js';
import { BASE_TEMPLATE, readDocumentFile, type StoredNode } from '../model/index.js';
import { createKeptParts } from './kept-parts.js';
import { createLineRecording } from './numbered-text.js';
import { createPagesTextEngine } from './text-engine.js';
import type { DrawnLines } from './text-engine-types.js';

const { node, cell, row, table, paragraph, heading, item, list } = blockBuilders(documentSchema);
const place = { width: 600 };

// The stand-in text layout, counting the text blocks it lays out.
function countingText() {
  const text = standInTextLayout();
  let laid = 0;
  const counted: BlockTextLayout = {
    ...text,
    layoutText: (block, at) => {
      laid += 1;
      return text.layoutText(block, at);
    },
  };
  return { text: counted, laid: () => laid };
}

// An item of a paragraph and a quote.
const nested = (index: number) =>
  item(paragraph(5 + index), node('blockquote', null, [paragraph(3)]));

const figure = (inner: ProseMirrorNode) =>
  node('table_figure', null, [node('table_caption', null, []), inner]);

// A table of `rows` rows of three one-paragraph cells, without its caption.
const longTable = (rows: number, typed = -1) =>
  table(
    { captionEnabled: false },
    ...Array.from({ length: rows }, (_, index) =>
      row(cell(1 + (index % 7)), cell(index === typed ? 90 : 3), cell(1)),
    ),
  );

// Replaces a row of a table, keeping every other row's node, as a keystroke in it does.
const withRow = (inner: ProseMirrorNode, index: number, next: ProseMirrorNode) =>
  inner.copy(inner.content.replaceChild(index, next));

// A small seeded generator, so a failing case can be run again.
function random(seed: number) {
  let value = seed;
  return () => {
    value = (value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return value / 2_147_483_648;
  };
}

const heightOf = (geometry: BlockGeometry) => (geometry.ok ? geometry.block.height : null);

// A laid-out block's numbers, each node it names by its type: what the pages read of it.
type Laid = string | number | boolean | null | undefined | Node | Laid[] | { [key: string]: Laid };
const shapeOf = <T extends object>(laid: T) =>
  JSON.stringify(laid, (key, field: Laid): Laid =>
    key === 'node' && field instanceof Node ? field.type.name : field,
  );

describe('the cells and items kept by node', () => {
  beforeEach(() => {
    installFakeCanvas();
  });

  it('DOCE-PAGINATION-11.17 lays out only the cell typed in when a long table is measured again', () => {
    const kept = createKeptParts(createLineRecording());
    const counting = countingText();
    const { layout } = standInBlockLayout({ text: counting.text, kept: kept.parts });
    const before = longTable(400);
    kept.measuring('key', () => layout.layoutBlock(figure(before), place));
    expect(counting.laid()).toBe(1200);
    const typed = withRow(before, 200, row(cell(1 + (200 % 7)), cell(90), cell(1)));
    const laid = counting.laid();
    const again = kept.measuring('key', () => layout.layoutBlock(figure(typed), place));
    // The row typed in is a new node, and its cells are too: only they are laid out.
    expect(counting.laid() - laid).toBe(3);
    const fresh = standInBlockLayout().layout.layoutBlock(figure(longTable(400, 200)), place);
    expect(heightOf(again)).toBe(heightOf(fresh));
    expect(shapeOf(again)).toEqual(shapeOf(fresh));
  });

  it('DOCE-PAGINATION-11.17 keeps nothing under another key or outside a measured block', () => {
    const kept = createKeptParts(createLineRecording());
    const counting = countingText();
    const { layout } = standInBlockLayout({ text: counting.text, kept: kept.parts });
    const inner = longTable(50);
    kept.measuring('key', () => layout.layoutBlock(figure(inner), place));
    const laid = counting.laid();
    // Another key, as after the numbers the block holds changed, lays every cell out again.
    kept.measuring('other', () => layout.layoutBlock(figure(inner), place));
    expect(counting.laid() - laid).toBe(150);
    // Lines recorded for drawing are laid out outside a measured block: every cell again.
    layout.layoutBlock(figure(inner), place);
    expect(counting.laid() - laid).toBe(300);
    kept.measuring('other', () => layout.layoutBlock(figure(inner), place));
    expect(counting.laid() - laid).toBe(300);
    // In a narrower place under the same key, as a table whose width changed, every cell again.
    const narrow = kept.measuring('other', () => layout.layoutBlock(figure(inner), { width: 200 }));
    expect(counting.laid() - laid).toBe(450);
    const fresh = standInBlockLayout().layout.layoutBlock(figure(inner), { width: 200 });
    expect(shapeOf(narrow)).toEqual(shapeOf(fresh));
    layout.layoutBlock(figure(inner), place);
    // After the engine forgets, the same key lays every cell out again.
    kept.forget();
    kept.measuring('other', () => layout.layoutBlock(figure(inner), place));
    expect(counting.laid() - laid).toBe(750);
  });

  it('DOCE-PAGINATION-11.17 lays out a cell holding more than paragraphs of text each time', () => {
    const kept = createKeptParts(createLineRecording());
    const counting = countingText();
    const { layout } = standInBlockLayout({ text: counting.text, kept: kept.parts });
    const titled = row(node('table_cell', null, [heading(4)]), cell(2), cell(2));
    const inner = withRow(longTable(20), 5, titled);
    kept.measuring('key', () => layout.layoutBlock(figure(inner), place));
    const laid = counting.laid();
    kept.measuring('key', () => layout.layoutBlock(figure(inner), place));
    // A heading's number is drawn in its text: its cell is laid out again, its row's others kept.
    expect(counting.laid() - laid).toBe(1);
  });

  it('DOCE-PAGINATION-11.17 lays out only the item typed in when a long list is measured again', () => {
    const kept = createKeptParts(createLineRecording());
    const counting = countingText();
    const { layout } = standInBlockLayout({ text: counting.text, kept: kept.parts });
    const items = Array.from({ length: 500 }, (_, index) => item(paragraph(10 + (index % 40))));
    const before = list(...items);
    kept.measuring('key', () => layout.layoutBlock(before, place));
    const laid = counting.laid();
    const typed = before.copy(before.content.replaceChild(250, item(paragraph(120))));
    const again = kept.measuring('key', () => layout.layoutBlock(typed, place));
    expect(counting.laid() - laid).toBe(1);
    const fresh = standInBlockLayout().layout.layoutBlock(typed, place);
    expect(shapeOf(again)).toEqual(shapeOf(fresh));
  });

  it('DOCE-PAGINATION-11.17 lays an item out again once it becomes the last, which drops its bottom margin', () => {
    const kept = createKeptParts(createLineRecording());
    const { layout } = standInBlockLayout({ kept: kept.parts });
    // Each item ends with a quote, whose bottom margin only the last item drops.
    const before = list(...Array.from({ length: 20 }, (_, index) => nested(index)));
    kept.measuring('key', () => layout.layoutBlock(before, place));
    const shorter = list(...Array.from({ length: 19 }, (_, index) => before.child(index)));
    const ended = kept.measuring('key', () => layout.layoutBlock(shorter, place));
    const fresh = standInBlockLayout().layout.layoutBlock(shorter, place);
    expect(shapeOf(ended)).toEqual(shapeOf(fresh));
  });
});

// One to nine words, by index.
const words = (index: number) =>
  Array.from({ length: 1 + (index % 9) }, (_, word) => `w${String(index + word)}`).join(' ');

const cellOf = (value: string): StoredNode => ({
  type: 'tableCell',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
});

// A one-section document of a table of `rows` rows and a list of `items` items.
function tableAndList(rows: number, items: number): StoredNode[] {
  return [
    {
      type: 'table',
      content: Array.from({ length: rows }, (_, index) => ({
        type: 'tableRow',
        content: [cellOf(words(index)), cellOf(words(index + 3))],
      })),
    },
    {
      type: 'bulletList',
      content: Array.from({ length: items }, (_, index) => ({
        type: 'listItem',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: words(index) }] }],
      })),
    },
  ];
}

// The text positions of a node's text blocks, in order.
function textBlockEnds(doc: ProseMirrorNode): number[] {
  const ends: number[] = [];
  doc.descendants((child, pos) => {
    if (child.isTextblock) ends.push(pos + child.nodeSize - 1);
    return !child.isTextblock;
  });
  return ends;
}

// The lines a container's text blocks draw, each named by its text, in order.
const drawnOf = (lines: ReadonlyMap<ProseMirrorNode, DrawnLines>) =>
  shapeOf([...lines].map(([node, drawn]) => ({ text: node.textContent, drawn })));

// The top-level blocks of the document's page content.
function blocksOf(doc: ProseMirrorNode): ProseMirrorNode[] {
  const found: ProseMirrorNode[] = [];
  doc.descendants((child) => {
    if (child.type.name !== 'page_content') return true;
    child.forEach((block) => found.push(block));
    return false;
  });
  return found;
}

describe('the pages engine with kept cells and items', () => {
  beforeEach(() => {
    installFakeCanvas();
  });

  it('DOCE-PAGINATION-11.17 measures every block as a fresh engine does, after random typing and edits', () => {
    const { doc } = readDocumentFile(
      { formatVersion: 1, sections: [{ content: tableAndList(60, 60) }] },
      documentSchema,
    );
    let state = EditorState.create({ doc });
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const next = random(11);
    for (let round = 0; round < 60; round += 1) {
      const ends = textBlockEnds(state.doc);
      const at = ends[Math.floor(next() * ends.length)] ?? 1;
      const roll = next();
      const tr = state.tr;
      if (roll < 0.6) tr.insertText(' longer words', at);
      else if (roll < 0.8) tr.delete(Math.max(at - 3, state.doc.resolve(at).start()), at);
      else tr.split(at);
      state = state.apply(tr);
      engine.number(state.doc, 'document');
      const fresh = createPagesTextEngine({ template: BASE_TEMPLATE });
      fresh.number(state.doc, 'document');
      for (const block of blocksOf(state.doc)) {
        expect(shapeOf(engine.measureBlock(block, null))).toEqual(
          shapeOf(fresh.measureBlock(block, null)),
        );
        // The lines its text blocks draw, each named by its text, as a fresh engine records them.
        expect(drawnOf(engine.nestedLines(block, null))).toEqual(
          drawnOf(fresh.nestedLines(block, null)),
        );
      }
      fresh.destroy();
    }
    engine.destroy();
  });
});

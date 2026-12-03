// The blocks of a body, cell, header, footer or comment: paragraphs read piece by piece, then put
// together, as the stored format holds them: list items into nested lists, quote paragraphs into
// one quote, a list paragraph into the list item before it, and captions and tables of contents
// resolved (`docx-captions.ts`). Content controls give the blocks they hold; other block content the
// stored format has no place for is left out.

import type { StoredNode } from '../../model/format/document-format.js';
import { childElement, childElements, childValue, type XmlElement } from '../xml-read.js';
import {
  type BlockReading,
  dropContents,
  type Entry,
  isNode,
  joinCaptions,
} from './docx-captions.js';
import { leaveOut } from './docx-inline.js';
import { type Piece, readParagraph } from './docx-paragraph.js';
import {
  joinDeletedMarks,
  type MarkBreak,
  markBreaks,
  reportFormatChanges,
  rowChange,
  withChange,
} from './docx-review.js';
import { readTable } from './docx-tables.js';

interface OpenList {
  readonly node: StoredNode & { content: StoredNode[] };
  readonly depth: number;
  readonly ordered: boolean;
  /** The numbering instance (`numId`) its items are numbered by. */
  readonly list: string;
}

type ItemNumbering = Extract<Piece, { kind: 'item' }>['list'];

interface Assembly {
  readonly out: Entry[];
  lists: OpenList[];
  /** The code block the last code line placed made, which a next line right after it joins. */
  code: StoredNode | null;
}

// A bulleted item whose text starts with a box character and a space, as the writer writes a
// checklist item and as checklists typed in Word look, is a checklist item without the box. A
// ticked item's text is struck through as the editor shows it, which is not the text's own.
const BOX = /^([\u2610\u2611\u2612])[ \u00a0]/;

// Inline content without a strikethrough.
function unstruck(node: StoredNode): StoredNode {
  const marks = node.marks?.filter((mark) => mark.type !== 'strike');
  if (!node.marks || marks?.length === node.marks.length) return node;
  const { marks: _, ...rest } = node;
  return marks?.length ? { ...rest, marks } : rest;
}

function checklistItem(paragraph: StoredNode, ordered: boolean): StoredNode {
  const [first, ...rest] = paragraph.content ?? [];
  const box = !ordered && first?.type === 'text' ? BOX.exec(first.text ?? '') : null;
  if (!first || !box) return { type: 'listItem', content: [paragraph] };
  const text = (first.text ?? '').slice(box[0].length);
  const checked = box[1] !== '\u2610';
  const kept = text ? [{ ...first, text }, ...rest] : rest;
  const content = checked ? kept.map(unstruck) : kept;
  const { content: _, ...bare } = paragraph;
  return {
    type: 'listItem',
    attrs: { checked },
    content: [content.length ? { ...bare, content } : bare],
  };
}

// Counts an item of a numbering at its depth, which restarts the numbering's deeper levels, as
// Word's do, and gives how many items it numbered there before.
function countItem(counts: Map<string, number>, { list, depth }: ItemNumbering): number {
  const key = `${list}/${String(depth)}`;
  const before = counts.get(key) ?? 0;
  counts.set(key, before + 1);
  for (let deeper = depth + 1; deeper <= 8; deeper += 1) counts.delete(`${list}/${String(deeper)}`);
  return before;
}

// A list item placed in the open lists: in the list at its depth when it is of the same kind and
// numbering, a new one nested in the last item above it, or a new list at the top. A new numbered
// list of a numbering that numbered items at its depth before goes on from them.
function placeItem(
  assembly: Assembly,
  piece: Extract<Piece, { kind: 'item' }>,
  counts: Map<string, number>,
): void {
  const { depth, ordered, start, list: numbering } = piece.list;
  const item = checklistItem(piece.node, ordered);
  const before = countItem(counts, piece.list);
  let lists = assembly.lists.filter((list) => list.depth <= depth);
  const top = lists[lists.length - 1];
  if (top?.depth === depth && top.ordered === ordered && top.list === numbering) {
    top.node.content.push(item);
    assembly.lists = lists;
    return;
  }
  if (top?.depth === depth) lists = lists.slice(0, -1);
  const first = start + before;
  const node = {
    type: ordered ? 'orderedList' : 'bulletList',
    ...(ordered && first !== 1 ? { attrs: { start: first } } : {}),
    content: [item],
  };
  const parent = lists[lists.length - 1]?.node.content.at(-1);
  if (parent) (parent.content ??= []).push(node);
  else assembly.out.push(node);
  assembly.lists = [...lists, { node, depth, ordered, list: numbering }];
}

// A later block of a list item: a ticked item's paragraph without the strikethrough the editor
// shows it with, as its first's (`checklistItem`).
function itemBlock(item: StoredNode, node: StoredNode): StoredNode {
  const struck = item.attrs?.checked === true && node.type === 'paragraph';
  return struck ? { ...node, content: node.content?.map(unstruck) } : node;
}

function place(assembly: Assembly, piece: Piece, reading: BlockReading): void {
  if (piece.kind === 'item') {
    placeItem(assembly, piece, reading.listCounts);
    return;
  }
  const item = assembly.lists.at(-1)?.node.content.at(-1);
  if (piece.kind === 'more' && item) {
    (item.content ??= []).push(itemBlock(item, piece.node));
    return;
  }
  assembly.lists = [];
  if (piece.kind === 'caption' || piece.kind === 'contents') assembly.out.push(piece);
  else if (piece.kind === 'quote') placeQuote(assembly.out, piece.node);
  else placeBlock(assembly, piece, reading);
}

// A block, a code line joining the code block before it, its bookmarks marking it.
function placeBlock(
  assembly: Assembly,
  piece: Extract<Piece, { kind: 'block' | 'more' }>,
  reading: BlockReading,
): void {
  const node = piece.kind === 'block' && piece.line ? placeCodeLine(assembly, piece.node) : null;
  if (!node) assembly.out.push(piece.node);
  const bookmarks = piece.kind === 'block' ? (piece.bookmarks ?? []) : [];
  for (const name of bookmarks) reading.bookmarks.set(name, node ?? piece.node);
}

// A code line, in the code block of the line just before it or a new one; the block it is in.
function placeCodeLine(assembly: Assembly, line: StoredNode): StoredNode {
  const last = assembly.code;
  if (last && assembly.out.at(-1) === last) {
    const text = [last, line].map((block) => block.content?.[0]?.text ?? '').join('\n');
    last.content = [{ type: 'text', text }];
    return last;
  }
  assembly.out.push(line);
  assembly.code = line;
  return line;
}

// A quote paragraph, in the quote just before it or a new one.
function placeQuote(out: Entry[], paragraph: StoredNode): void {
  const last = out[out.length - 1] ?? null;
  if (isNode(last) && last.type === 'blockquote') {
    (last.content ??= []).push(paragraph);
  } else out.push({ type: 'blockquote', content: [paragraph] });
}

// A header cell without the bold its own table style supplies. Nested tables style their own cells.
function dropHeaderBold(node: StoredNode): void {
  if (node.type === 'table') return;
  if (node.type === 'text' && node.marks) {
    node.marks = node.marks.filter((mark) => mark.type !== 'bold');
    if (!node.marks.length) delete node.marks;
  }
  node.content?.forEach(dropHeaderBold);
}

// Whether a content control is a table of contents Word built.
const isContentsControl = (sdt: XmlElement) =>
  /table of contents/i.test(
    childValue(childElement(childElement(sdt, 'w:sdtPr'), 'w:docPartObj'), 'w:docPartGallery') ??
      '',
  );

// Alternative block content: its first choice's pieces, or its fallback's when the choice gives
// none, as for run content.
function alternativeBlocks(element: XmlElement, reading: BlockReading): Piece[] {
  const pieces = (name: string) =>
    childElements(childElement(element, name)).flatMap((child) => piecesOf(child, reading));
  const choice = pieces('mc:Choice');
  return choice.length ? choice : pieces('mc:Fallback');
}

// The pieces one block-level element gives.
function piecesOf(element: XmlElement, reading: BlockReading): Piece[] {
  switch (element.name) {
    case 'w:p':
      reportFormatChanges(element, reading);
      return readParagraph(element, reading);
    case 'w:tbl': {
      reportFormatChanges(element, reading);
      const inTable = { ...reading, inTable: true };
      const table = readTable(element, {
        readRow: (tr) => rowChange(tr, reading),
        readCell: (tc, { header, mark }) => {
          const read = readBlocks(tc, inTable);
          const blocks = mark ? withChange(read, mark) : read;
          if (header) blocks.forEach(dropHeaderBold);
          return blocks;
        },
        budget: reading.budget,
      });
      if (table) {
        reading.warnings.add('table-style-applied');
        return [{ kind: 'block', node: table }];
      }
      reading.warnings.add('content-left-out', 'empty table');
      return [];
    }
    case 'w:sdt':
      if (isContentsControl(element)) return [{ kind: 'contents' }];
      return childElements(childElement(element, 'w:sdtContent')).flatMap((child) =>
        piecesOf(child, reading),
      );
    case 'w:customXml':
    case 'w:ins':
    case 'w:moveTo':
      return childElements(element).flatMap((child) => piecesOf(child, reading));
    case 'mc:AlternateContent':
      return alternativeBlocks(element, reading);
    case 'w:altChunk':
      reading.warnings.add('content-left-out', 'embedded document');
      return [];
    default:
      return leaveOut(element, reading);
  }
}

/** The blocks of a container's block-level children (DOCE-IMPORT-2.2). */
export function readBlocks(container: XmlElement | null, reading: BlockReading): StoredNode[] {
  return readBlockElements(childElements(container), reading);
}

const TEXT_BLOCKS = new Set(['paragraph', 'heading']);

// Records a kept paragraph mark's change as a suggested break on the block a paragraph starts with
// (DOCE-SUGGESTIONS-1.4), when it is a text block right after another; else the change is applied
// as accepted, its paragraphs apart.
function recordBreak(
  assembly: Assembly,
  pieces: readonly Piece[],
  { pending, reading }: { pending: MarkBreak; reading: BlockReading },
): void {
  const first = pieces[0];
  const before = assembly.out.at(-1);
  const recordable =
    first?.kind === 'block' &&
    TEXT_BLOCKS.has(first.node.type) &&
    !assembly.lists.length &&
    isNode(before ?? null) &&
    TEXT_BLOCKS.has((before as StoredNode).type);
  if (!recordable) {
    reading.warnings.add('review-change-applied', 'paragraph mark');
    return;
  }
  const { attrs } = reading.changeMark(pending.kind, pending.element);
  const record = {
    change: pending.kind === 'insertion' ? 'insert' : 'delete',
    id: attrs?.id,
    author: attrs?.author ?? null,
  };
  first.node.attrs = { ...first.node.attrs, suggestionBreak: record };
}

/** The blocks of a run of block-level elements. */
export function readBlockElements(
  elements: readonly XmlElement[],
  reading: BlockReading,
): StoredNode[] {
  const assembly: Assembly = { out: [], lists: [], code: null };
  const breaks = markBreaks(elements, reading);
  for (const element of joinDeletedMarks(elements, reading, breaks)) {
    const pieces = piecesOf(element, reading);
    const pending = breaks.get(element);
    if (pending) recordBreak(assembly, pieces, { pending, reading });
    for (const piece of pieces) place(assembly, piece, reading);
  }
  dropContents(assembly.out, reading);
  joinCaptions(assembly.out, reading);
  return assembly.out.filter(isNode);
}

export type { BlockReading } from './docx-captions.js';

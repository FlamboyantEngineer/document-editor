// The lines the pages draw each forced block on, page by page, read from the layout engine's
// result rather than from the DOM (DOCE-PAGINATION-11.3): what a test compares the drawn lines with.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { findFootnoteNumber, footnoteNumbersKey } from '../engine/footnote-numbers.js';
import type { LineTable, TextLine } from '../layout-engine/line-table.js';
import { shownRanges } from '../layout-engine/line-visibility.js';
import { splitPartOf } from '../model/pagination/split-part.js';
import { countPrefix } from '../utils/count-prefix.js';
import { isString } from '../utils/value-guards.js';
import type { Writable } from '../utils/writable.js';
import type { ForcedBlock } from './forced-blocks.js';
import { forcedLinesKey } from './forced-lines.js';
import { type ForcedRegion, pagesForcedBlocks } from './forced-regions.js';
import { insertedTexts } from './inserted-texts.js';
import { pageVariablesKey, shownVariableWords, type ShownWord } from './page-variables.js';

/** A computed line of a block: content offsets in the whole block, and the text between them. */
export interface ComputedLine {
  readonly from: number;
  readonly to: number;
  /**
   * The line's text as the page draws it: footnote markers' numbers and template variables' values
   * in it, other inline atoms and hard breaks as nothing, as their text is not the writer's.
   */
  readonly text: string;
}

/** A text block of a page, and the lines the engine computed for it. */
export interface BlockTextLines {
  readonly elementId: string;
  /** Which part of a split block it is, from 0. */
  readonly part: number;
  readonly type: string;
  /** Where it is in the pages' document. */
  readonly pos: number;
  /** Where its content starts in the whole block. */
  readonly start: number;
  /** Its lines on this page; null when the browser draws it on its own lines. */
  readonly lines: readonly ComputedLine[] | null;
  /** Why the browser draws it, when it does. */
  readonly reason?: string | undefined;
  /** Whether it is inside a top-level block, such as a paragraph in a table's cell. */
  readonly nested?: true | undefined;
  /** The page region it is in, when it is in a header, footer or footnote area. */
  readonly region?: ForcedRegion | undefined;
  /**
   * For a caption without an element id of its own, as a later part's copy, the element id and
   * split part of the object it captions, whose holder draws it.
   */
  readonly captionOf?: { readonly elementId: string; readonly part: number } | undefined;
}

/** A page's top-level text blocks, in order. */
export interface PageTextLines {
  readonly blocks: readonly BlockTextLines[];
}

interface ReadPart {
  readonly part: number;
  readonly end: number;
}

interface Reading {
  /** The last part read for each element, with its ending offset in the whole block. */
  readonly before: Map<string, ReadPart>;
  /** The number the pages draw for the footnote marker at a position, if any. */
  readonly markerAt: (pos: number) => string;
  /** The value the pages draw for the template variable at a position, if any. */
  readonly variableAt: (pos: number) => readonly ShownWord[];
}

function startOfPart(
  before: Map<string, ReadPart>,
  element: ProseMirrorNode,
  {
    elementId,
    part,
    size,
  }: { readonly elementId: string; readonly part: number; readonly size: number },
): number {
  const key = `${element.type.name}:${elementId}`;
  const previous = before.get(key);
  // A split inside a wrapped code line drops nothing. A split at a line break drops its LF.
  const newline =
    element.attrs.codeBlockContinued === true && element.attrs.codeLineContinued !== true ? 1 : 0;
  const start = previous?.part === part - 1 ? previous.end + newline : 0;
  before.set(key, { part, end: start + size });
  return start;
}

function blockOf(reading: Reading, block: ForcedBlock, region?: ForcedRegion): BlockTextLines {
  const { node, pos, table, reason } = block;
  // Linked code is read as its element, with the lines of the code it is laid out as.
  const element = block.owner ?? node;
  const id: unknown = element.attrs.dataId;
  const elementId = isString(id) ? id : '';
  const part = splitPartOf(element) ?? 0;
  // A header's, footer's or footnote area's block is whole on the page it is drawn on.
  const start =
    elementId && !region
      ? startOfPart(reading.before, element, { elementId, part, size: node.content.size })
      : 0;
  const blockTextLines: Writable<BlockTextLines> = {
    elementId,
    part,
    type: element.type.name,
    pos,
    start,
    lines:
      table?.lines.map(({ from, to, side, wordOffset }, index) => ({
        from: from + start,
        to: to + start,
        // A later part's caption is laid out over the text it shows, not its content.
        text:
          table.text?.slice(from, to) ??
          ownText(node, {
            from,
            to,
            hidden: table.hidden,
            sides: { from: cutOf({ side, wordOffset }), to: cutOf(table.lines[index + 1]) },
            marker: (offset) => reading.markerAt(pos + 1 + offset),
            variable: (offset) => reading.variableAt(pos + 1 + offset),
          }),
      })) ?? null,
  };
  if (reason) blockTextLines.reason = reason;
  if (block.nested) blockTextLines.nested = true as const;
  if (region) blockTextLines.region = region;
  Object.assign(blockTextLines, captionOf(block, elementId));
  return blockTextLines;
}

// The object a caption without an element id captions, by which a reader finds it.
function captionOf(block: ForcedBlock, elementId: string): Pick<BlockTextLines, 'captionOf'> {
  const object = block.holder?.lastChild;
  const id: unknown = object?.attrs.dataId;
  if (elementId || !object || !isString(id) || !id) return {};
  return { captionOf: { elementId: id, part: Number(object.attrs.splitPartIndex ?? 0) } };
}

interface TextBetween {
  readonly from: number;
  readonly to: number;
  readonly hidden: LineTable['hidden'];
  /** The number drawn for the footnote marker at a content offset. */
  readonly marker: (offset: number) => string;
  /**
   * Where a line starting or ending among or inside a variable's words starts and ends
   * (`TextLine.side`, `TextLine.wordOffset`): its own start, and the next line's.
   */
  readonly sides: { readonly from?: ValueCut | undefined; readonly to?: ValueCut | undefined };
  /** The words drawn for the template variable at a content offset. */
  readonly variable: (offset: number) => readonly ShownWord[];
}

// Where a line starts among a variable's words: after the element at an odd `side`, or `offset`
// characters into the text of the word's element at `side`.
interface ValueCut {
  readonly side: number;
  readonly offset?: number | undefined;
}

const cutOf = (line: Pick<TextLine, 'side' | 'wordOffset'> | undefined): ValueCut | undefined =>
  line?.side === undefined ? undefined : { side: line.side, offset: line.wordOffset };

// The index of the word a cut is in or before, and how far into its text: the words are ordered
// by side, so the bound is found without rescanning the value.
function wordAt(words: readonly ShownWord[], cut: ValueCut): readonly [number, number] {
  const inside = cut.offset !== undefined;
  const index = countPrefix(
    words.length,
    (at) => (words[at]?.side ?? Infinity) < cut.side + (inside ? 0 : 1),
  );
  return [index, cut.offset ?? 0];
}

// The words of a variable's value on a line, the variable's content starting at `inside`: past
// where the line starts, when it starts among or inside them, and before where the next line
// starts, when it ends there.
function valueOnLine(words: readonly ShownWord[], inside: number, at: TextBetween): string {
  const after = at.from === inside ? at.sides.from : undefined;
  const before = at.to === inside ? at.sides.to : undefined;
  const [first, skip] = after ? wordAt(words, after) : [0, 0];
  const [last, keep] = before ? wordAt(words, before) : [words.length, 0];
  const parts = words.slice(first, keep > 0 ? last + 1 : last).map((word) => word.text);
  const end = parts.length - 1;
  if (keep > 0) parts[end] = (parts[end] ?? '').slice(0, keep);
  if (skip > 0) parts[0] = (parts[0] ?? '').slice(skip);
  return parts.join('');
}

// A block's own text between two content offsets: its text nodes', its footnote markers' numbers
// and its template variables' values, as the page draws them, none of its other inline atoms'.
function ownText(node: ProseMirrorNode, at: TextBetween): string {
  const { hidden, marker, variable } = at;
  let text = '';
  // A line among a variable's words spans no content: it is read at its place, where the variable is.
  const shown =
    at.from === at.to ? [[at.from, at.to] as const] : shownRanges(hidden, at.from, at.to);
  for (const [start, end] of shown) {
    node.nodesBetween(start, end, (child, pos) => {
      if (child.isText) text += (child.text ?? '').slice(Math.max(0, start - pos), end - pos);
      else if (child.type.name === 'footnote_reference') text += marker(pos);
      else if (child.type.name === 'template_variable')
        text += valueOnLine(variable(pos), pos + 1, at) + child.textContent;
      return !child.isAtom && child.type.name !== 'template_variable';
    });
  }
  return text;
}

/**
 * The lines a pages' state draws its forced blocks on, top-level paragraphs and headings and those
 * in tables (`forcedBlocksOf`); none without forced lines.
 */
export function pageTextLines(state: EditorState): PageTextLines[] {
  const engine = forcedLinesKey.getState(state)?.engine;
  if (!engine) return [];
  const numbers = footnoteNumbersKey.getState(state)?.set;
  const markerAt = (pos: number) => {
    const number = numbers
      ? findFootnoteNumber(numbers.find(pos, pos + 1).filter((each) => each.from === pos))
      : null;
    return number === null ? '' : String(number);
  };
  const shown = pageVariablesKey.getState(state);
  // A variable's words are widgets at its content's start, shared by every line it spans.
  const wordsAt = new Map<number, readonly ShownWord[]>();
  const variableAt = (pos: number) => {
    const cached = wordsAt.get(pos);
    if (cached) return cached;
    const words = shownVariableWords(shown, pos + 1);
    wordsAt.set(pos, words);
    return words;
  };
  const inserted = insertedTexts(state, [forcedLinesKey], engine.hiddenSuggestion());
  const reading: Reading = { before: new Map(), markerAt, variableAt };
  return pagesForcedBlocks(state, engine, inserted).map((blocks) => ({
    blocks: blocks.map(({ block, region }) => blockOf(reading, block, region)),
  }));
}

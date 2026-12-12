// The text search reads: each text block's characters, an inline node read whole as the text it
// shows, and whether a match may be replaced; and the query the selection seeds a search with.

import type { Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { LAYOUT_VARIABLES, storedValues } from '../model/document-values.js';
import { type DocumentValues, getRegionKind, type RegionKind } from '../model/index.js';
import { nodesInRanges } from '../utils/changed-ranges.js';
import { isString } from '../utils/value-guards.js';
import { isEditRangeLocked } from './edit-lock.js';
import { selectedReading } from './editor-reading.js';
import { holdsHostContent, isHostContentAt } from './host-content.js';

/** How a query matches. */
export interface SearchOptions {
  /** Include every stored revision, even text the current editor hides. */
  readonly model?: boolean | undefined;
  readonly caseSensitive?: boolean | undefined;
  /** Matches only whole words. */
  readonly wholeWord?: boolean | undefined;
}

/** A match, by its positions in the document. */
export interface SearchMatch {
  readonly from: number;
  readonly to: number;
  /** Visible runs for a match that crosses hidden content. Such matches are navigation only. */
  readonly parts?: readonly SearchMatch[];
}

// Page headers and footers, which the template fills, and the footnote areas: the document's body
// is searched, its notes not.
const skipped: ReadonlySet<RegionKind | null> = new Set(['header', 'footer', 'footnotes']);

// The longest selection that seeds a search; a longer one is a passage, not a query.
const seedLimit = 200;

const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

function pattern(query: string, { caseSensitive, wholeWord }: SearchOptions): RegExp | null {
  // A query of spaces alone would match every gap between words: it finds nothing.
  if (!query.trim()) return null;
  // A word goes on through letters, numbers and the marks combining with them.
  const word = String.raw`[\p{L}\p{N}\p{M}]`;
  const body = wholeWord ? `(?<!${word})${escape(query)}(?!${word})` : escape(query);
  return new RegExp(body, caseSensitive ? 'gu' : 'giu');
}

// The text a node's DOM spec writes, such as a mention's `@` and label or a marker's number.
function specText<S>(spec: S): string {
  if (isString(spec)) return spec;
  if (!Array.isArray(spec)) return '';
  return spec.slice(1).map(specText).join('');
}

/**
 * The text an inline node shows: its `leafText`, such as a value it shows, the text it holds, or
 * the text its rendering writes; one object character when it shows none.
 */
export function shownText(node: ProseMirrorNode, values: DocumentValues): string {
  if (node.isText) return node.text ?? '';
  if (node.type.name === 'template_variable') {
    const key = String(node.attrs.variableKey ?? '');
    if (!LAYOUT_VARIABLES.has(key) && Object.hasOwn(values, key)) return values[key] || '￼';
  }
  const leafText = node.type.spec.leafText?.(node);
  if (leafText) return leafText;
  if (node.content.size > 0) return node.textContent || '￼';
  return specText(node.type.spec.toDOM?.(node)) || '￼';
}

interface SearchSpan {
  readonly document: SearchMatch;
  readonly display: SearchMatch;
  readonly isText: boolean;
}

/** A text block's displayed text and the corresponding range of each inline child. */
export function searchedText(node: ProseMirrorNode, pos: number, values: DocumentValues) {
  let text = '';
  const spans: SearchSpan[] = [];
  node.forEach((child, offset) => {
    const start = pos + 1 + offset;
    const displayStart = text.length;
    text += shownText(child, values);
    spans.push({
      document: { from: start, to: start + child.nodeSize },
      display: { from: displayStart, to: text.length },
      isText: child.isText,
    });
  });
  return { text, spans };
}

/** Translates ordered matches between displayed text and the document, expanding inline objects whole. */
export function searchRangeReader(spans: SearchSpan[], input: 'document' | 'display') {
  const output = input === 'document' ? 'display' : 'document';
  let index = 0;
  function spanAt(position: number) {
    let span = spans[index];
    while (span && span[input].to <= position) span = spans[++index];
    return span;
  }
  return (from: number, to: number): SearchMatch | null => {
    const first = spanAt(from);
    const last = spanAt(to - 1);
    if (!first || !last) return null;
    return {
      from: first[output].from + (first.isText ? from - first[input].from : 0),
      to: last[output].to - (last.isText ? last[input].to - to : 0),
    };
  };
}

type Query = { readonly query: string; readonly options: SearchOptions };

// Add each distinct document range matched in one text block.
function appendBlockMatches(
  matches: SearchMatch[],
  {
    node,
    pos,
    regexp,
    values,
  }: { node: ProseMirrorNode; pos: number; regexp: RegExp; values: DocumentValues },
) {
  const { text, spans } = searchedText(node, pos, values);
  const toDocument = searchRangeReader(spans, 'display');
  for (const match of text.matchAll(regexp)) {
    const range = toDocument(match.index, match.index + match[0].length);
    if (!range) continue;
    const previous = matches.at(-1);
    if (previous?.from === range.from && previous.to === range.to) continue;
    matches.push(range);
  }
}

/**
 * Each match of a query in the document's text blocks, page headers, footers and footnote areas
 * left out.
 */
export function findMatches(doc: ProseMirrorNode, { query, options }: Query): SearchMatch[] {
  const regexp = pattern(query, options);
  if (!regexp) return [];
  const values = storedValues(doc);
  const matches: SearchMatch[] = [];
  doc.descendants((node, pos) => {
    if (skipped.has(getRegionKind(node))) return false;
    if (!node.isTextblock) return true;
    appendBlockMatches(matches, { node, pos, regexp, values });
    return false;
  });
  return matches;
}

/**
 * Each match of a query in the text blocks at some positions, in their order, those in page
 * headers, footers and footnote areas left out; as `findMatches` finds them, without walking the
 * document.
 */
export function findMatchesInBlocks(
  doc: ProseMirrorNode,
  blocks: readonly number[],
  { query, options }: Query,
): SearchMatch[] {
  const regexp = pattern(query, options);
  if (!regexp) return [];
  const values = storedValues(doc);
  const matches: SearchMatch[] = [];
  for (const pos of blocks) {
    const node = doc.nodeAt(pos);
    const $pos = doc.resolve(pos);
    let shown = Boolean(node?.isTextblock);
    for (let depth = $pos.depth; shown && depth > 0; depth -= 1) {
      if (skipped.has(getRegionKind($pos.node(depth)))) shown = false;
    }
    if (node && shown) appendBlockMatches(matches, { node, pos, regexp, values });
  }
  return matches;
}

/**
 * Whether the writer may replace a match: it is plain text, holding no inline node such as a
 * mention or a value the document shows, none of it is locked and it is not the host's content.
 */
export function isMatchReplaceable(
  state: EditorState,
  match: SearchMatch,
  doc = state.doc,
): boolean {
  if (match.parts || isEditRangeLocked(state, match, doc)) return false;
  return isTextRange(doc, match);
}

/** Whether a contiguous range contains only plain text in the document’s own content. */
export function isTextRange(doc: ProseMirrorNode, match: SearchMatch): boolean {
  // A match sits in one text block, so its start tells whether an embed or an output holds it.
  if (isHostContentAt(doc, match.from)) return false;
  let plain = true;
  doc.nodesBetween(match.from, match.to, (node) => {
    if (node.isInline && !node.isText) plain = false;
    return plain;
  });
  return plain;
}

/** A match the writer may replace, with the marks of its first character, which replace it. */
interface ReplaceableMatch {
  readonly match: SearchMatch;
  readonly marks: readonly Mark[];
}

/** Reads the first character’s marks for each plain text range in a block, before lock checks. */
export function readTextMatchMarks(block: ProseMirrorNode, start: number) {
  // Ordered matches share a cursor, so no preview or replacement starts a new scan of the block.
  let index = 0;
  let first = block.maybeChild(index);
  let end = start + (first?.nodeSize ?? 0);
  return (match: SearchMatch): readonly Mark[] | null => {
    if (match.parts) return null;
    const { from, to } = match;
    while (first && end <= from) {
      first = block.maybeChild(++index);
      end += first?.nodeSize ?? 0;
    }
    if (!first?.isText) return null;
    for (let at = end, next = index + 1; at < to; next += 1) {
      const child = block.child(next);
      if (!child.isText) return null;
      at += child.nodeSize;
    }
    return first.marks;
  };
}

/**
 * Each of some matches, in order, that the writer may replace (`isMatchReplaceable`), with its
 * first character's marks, found in one walk of the document rather than one for each match.
 */
export function replaceableMatches(
  state: EditorState,
  matches: readonly SearchMatch[],
): ReplaceableMatch[] {
  const found: ReplaceableMatch[] = [];
  let next = 0;
  nodesInRanges(state.doc, matches, (node, pos) => {
    // What the host owns is never replaced, so its matches are passed over.
    if (holdsHostContent(node)) return false;
    if (!node.isTextblock) return true;
    const read = readTextMatchMarks(node, pos + 1);
    while ((matches[next]?.from ?? Infinity) < pos) next += 1;
    for (
      let match = matches[next];
      match && match.to < pos + node.nodeSize;
      match = matches[next]
    ) {
      next += 1;
      const marks = read(match);
      if (marks && !isEditRangeLocked(state, match)) found.push({ match, marks });
    }
    return false;
  });
  return found;
}

/**
 * The query a selection seeds a search with: the text it selects in one text block, inline nodes
 * read as the text they show; null for an empty selection, one across blocks or a long passage.
 */
export function getSearchSeed(editor: EditorState): string | null {
  const state = selectedReading(editor);
  const { $from, $to, empty } = state.selection;
  if (empty || !$from.sameParent($to) || !$from.parent.isTextblock) return null;
  const values = storedValues(state.doc);
  let text = '';
  $from.parent.forEach((child, offset) => {
    const start = $from.start() + offset;
    const end = start + child.nodeSize;
    if (end <= $from.pos || start >= $to.pos) return;
    text += child.isText
      ? (child.text ?? '').slice(Math.max($from.pos - start, 0), $to.pos - start)
      : shownText(child, values);
  });
  return text.trim() && text.length <= seedLimit ? text : null;
}

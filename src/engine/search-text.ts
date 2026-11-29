// The text search reads: each text block's characters, an inline node read whole as the text it
// shows, and whether a match may be replaced; and the query the selection seeds a search with.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import {
  type DocumentValues,
  LAYOUT_VARIABLES,
  type RegionKind,
  regionKind,
  storedValues,
} from '../model/index.js';
import { isEditRangeLocked } from './edit-lock.js';
import { isHostContentAt } from './host-content.js';

/** How a query matches. */
export interface SearchOptions {
  readonly caseSensitive?: boolean | undefined;
  /** Matches only whole words. */
  readonly wholeWord?: boolean | undefined;
}

/** A match, by its positions in the document. */
export interface SearchMatch {
  readonly from: number;
  readonly to: number;
}

// Page headers and footers, which the template fills, and the footnote areas: the document's body
// is searched, its notes not.
const skipped: ReadonlySet<RegionKind | null> = new Set(['header', 'footer', 'footnotes']);

// The longest selection that seeds a search; a longer one is a passage, not a query.
const seedLimit = 200;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function pattern(query: string, { caseSensitive, wholeWord }: SearchOptions): RegExp | null {
  // A query of spaces alone would match every gap between words: it finds nothing.
  if (!query.trim()) return null;
  // A word goes on through letters, numbers and the marks combining with them.
  const word = '[\\p{L}\\p{N}\\p{M}]';
  const body = wholeWord ? `(?<!${word})${escape(query)}(?!${word})` : escape(query);
  return new RegExp(body, caseSensitive ? 'gu' : 'giu');
}

// The text a node's DOM spec writes, such as a mention's `@` and label or a marker's number.
function specText(spec: unknown): string {
  if (typeof spec === 'string') return spec;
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

/**
 * A text block's text as search reads it, with the range of the document each character stands
 * for: a character of text itself, or the whole of the inline node that shows it, which a match
 * then covers whole.
 */
export function searchedText(
  node: ProseMirrorNode,
  pos: number,
  values: DocumentValues,
): { text: string; spans: SearchMatch[] } {
  let text = '';
  const spans: SearchMatch[] = [];
  node.forEach((child, offset) => {
    const start = pos + 1 + offset;
    const read = shownText(child, values);
    text += read;
    for (let index = 0; index < read.length; index += 1) {
      spans.push(
        child.isText
          ? { from: start + index, to: start + index + 1 }
          : { from: start, to: start + child.nodeSize },
      );
    }
  });
  return { text, spans };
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
  for (const match of text.matchAll(regexp)) {
    const first = spans[match.index];
    const last = spans[match.index + match[0].length - 1];
    if (!first || !last) continue;
    const previous = matches.at(-1);
    if (previous?.from === first.from && previous.to === last.to) continue;
    matches.push({ from: first.from, to: last.to });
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
    if (skipped.has(regionKind(node))) return false;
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
      if (skipped.has(regionKind($pos.node(depth)))) shown = false;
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
  if (isEditRangeLocked(state, match, doc)) return false;
  // A match sits in one text block, so its start tells whether an embed or an output holds it.
  if (isHostContentAt(doc, match.from)) return false;
  let plain = true;
  doc.nodesBetween(match.from, match.to, (node) => {
    if (node.isInline && !node.isText) plain = false;
    return plain;
  });
  return plain;
}

/**
 * The query a selection seeds a search with: the text it selects in one text block, inline nodes
 * read as the text they show; null for an empty selection, one across blocks or a long passage.
 */
export function searchSeed(state: EditorState): string | null {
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

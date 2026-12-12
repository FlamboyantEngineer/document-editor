// A read-only decision on a copy. The same positions describe the text laid out on pages,
// the clipboard selection and visible search results (DOCE-PAGINATION-11.12).
import type { Node } from 'prosemirror-model';
import { EditorState, type Transaction } from 'prosemirror-state';
import { Mapping } from 'prosemirror-transform';
import { listFootnotes } from './footnote-model.js';
import { decideForReading } from './suggestion-decisions.js';
import { piecesOf } from './suggestion-pieces.js';

export interface Reading {
  readonly doc: Node;
  /** Source to reading. Callers that need to extend the mapping must copy it first. */
  readonly mapping: Mapping;
}

const accepted = new WeakMap<Node, Reading>();
const rejected = new WeakMap<Node, Reading>();
const markedAccepted = new WeakMap<Node, Reading>();
const markedRejected = new WeakMap<Node, Reading>();

/** Resolve the chosen reading without running the writer's plugins, history or room binding. */
export function suggestionReading(
  doc: Node,
  markup: 'all' | 'simple' | 'final' | 'original',
): Reading {
  if (markup === 'all') return { doc, mapping: new Mapping() };
  const cache = markup === 'original' ? rejected : accepted;
  const found = cache.get(doc);
  if (found) return found;
  const reading = readDecision(doc, markup === 'original' ? 'reject' : 'accept');
  cache.set(doc, reading);
  return reading;
}

function readDecision(doc: Node, decision: 'accept' | 'reject'): Reading {
  if (!piecesOf(doc).length) return { doc, mapping: new Mapping() };
  const tr = EditorState.create({ doc }).tr;
  decideForReading(tr, decision);
  // Without the footnote plugin a deleted marker would leave its entry in search results.
  // Delete just uncited entries, keeping the mapping inside every surviving note exact.
  const entries = [...listFootnotes(tr.doc).values()]
    .flatMap(({ marker, entry }) => (marker === null && entry !== null ? [entry] : []))
    .sort((a, b) => b - a);
  for (const at of entries) {
    const entry = tr.doc.nodeAt(at);
    if (entry) tr.delete(at, at + entry.nodeSize);
  }
  return { doc: tr.doc, mapping: tr.mapping };
}

/**
 * The reading pages lay out: the chosen reading with its kept suggestions marked again, and the
 * inline text the reading leaves out put back with its mark, which the layout engine hides and
 * gives no room, so the simple markup bars each line suggested text shows on and a removed text's
 * marker keeps its place (DOCE-EDITOR-6.5). The mapping goes from the document to this reading.
 */
export function markedSuggestionReading(doc: Node, markup: 'all' | 'final' | 'original'): Reading {
  const reading = suggestionReading(doc, markup);
  if (markup === 'all' || reading.doc === doc) return reading;
  const cache = markup === 'original' ? markedRejected : markedAccepted;
  const found = cache.get(doc);
  if (found) return found;
  const [kept, hidden] =
    markup === 'original' ? ['deletion', 'insertion'] : ['insertion', 'deletion'];
  const tr = EditorState.create({ doc: reading.doc }).tr;
  doc.descendants((node, pos) => {
    if (!node.isInline) return true;
    const names = new Set(node.marks.map((mark) => mark.type.name));
    if (names.has(hidden) && keptBlock(reading, doc.resolve(pos).start()))
      putBack(tr, reading, { node, pos });
    else if (names.has(kept)) markAgain(tr, reading, { node, pos, name: kept });
    return false;
  });
  if (!tr.docChanged) {
    cache.set(doc, reading);
    return reading;
  }
  const mapping = reading.mapping.slice();
  mapping.appendMapping(tr.mapping);
  const marked = { doc: tr.doc, mapping };
  cache.set(doc, marked);
  return marked;
}

interface Placed {
  readonly node: Node;
  readonly pos: number;
}

function markAgain(
  tr: Transaction,
  reading: Reading,
  { node, pos, name }: Placed & { name: string },
) {
  const from = reading.mapping.mapResult(pos, 1);
  const to = reading.mapping.mapResult(pos + node.nodeSize, -1);
  if (from.deleted || to.deleted || from.pos >= to.pos) return;
  for (const mark of node.marks)
    if (mark.type.name === name) tr.addMark(tr.mapping.map(from.pos), tr.mapping.map(to.pos), mark);
}

// Whether the block holding a position stays in the reading, if perhaps joined to another.
const keptBlock = (reading: Reading, start: number) =>
  !reading.mapping.mapResult(start, 1).deletedAcross;

// Text the reading removed goes back where it was, after any put back before it, when that place
// still takes inline content; text in a block the reading removed stays out.
function putBack(tr: Transaction, reading: Reading, { node, pos }: Placed) {
  const at = tr.mapping.map(reading.mapping.map(pos, -1), 1);
  const $at = tr.doc.resolve(at);
  if (!$at.parent.inlineContent || !$at.parent.type.contentMatch.matchType(node.type)) return;
  if (!$at.parent.canReplaceWith($at.index(), $at.index(), node.type, node.marks)) return;
  tr.insert(at, node);
}

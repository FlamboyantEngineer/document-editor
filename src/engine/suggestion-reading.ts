// A read-only decision on a copy. The same positions describe the text laid out on pages,
// the clipboard selection and visible search results (DOCE-PAGINATION-11.12).
import type { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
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

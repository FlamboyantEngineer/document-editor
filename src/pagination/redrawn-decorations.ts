// A canonical decoration set drawn on the pages again only where it changed. When a plugin records
// how its new set was made from the one before (`noteRedrawn`) and the pages drew that one, the
// pages take their copy of it through their own change since, and map onto them only the
// decorations in the ranges the set drew again and in the ranges the pages changed. Typing beside
// a hundred thousand marked matches then maps a few decorations, not all of them, as it did before
// (DOCE-PAGINATION-7.13).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { Mapping } from 'prosemirror-transform';
import { type Decoration, DecorationSet } from 'prosemirror-view';
import { type DecorationChange, redrawnFrom } from '../utils/decoration-changes.js';
import { decorationKind, decorationSpec, isInlineDecoration } from './decoration-parts.js';
import type { ProjectionMap } from './projection-map.js';

/** A canonical set, of a canonical document, as drawn on the pages of one projection map. */
export interface ProjectedSet {
  readonly doc: ProseMirrorNode;
  readonly map: ProjectionMap;
  readonly set: DecorationSet;
}

interface Range {
  readonly from: number;
  readonly to: number;
}

// The most recorded changes a set is followed back through, and the most changes of the pages.
const CHANGES = 8;
const PAGE_CHANGES = 32;

/** The pages' document's changes, each by the document it made, so a set drawn before can follow. */
export interface PagesChanges {
  /** Records a transaction of the pages. */
  note(tr: Transaction): void;
  /** The changes from one document of the pages to a later one; null when they are not known. */
  between(from: ProseMirrorNode, to: ProseMirrorNode): Mapping | null;
}

export function createPagesChanges(): PagesChanges {
  const made = new WeakMap<ProseMirrorNode, { before: ProseMirrorNode; mapping: Mapping }>();
  return {
    note(tr) {
      if (tr.docChanged) made.set(tr.doc, { before: tr.before, mapping: tr.mapping });
    },
    between(from, to) {
      const steps: Mapping[] = [];
      let at = to;
      while (at !== from) {
        const change = made.get(at);
        if (!change || steps.length >= PAGE_CHANGES) return null;
        steps.unshift(change.mapping);
        at = change.before;
      }
      const mapping = new Mapping();
      for (const step of steps) mapping.appendMapping(step);
      return mapping;
    },
  };
}

// The recorded changes from a set the pages drew to `set`, oldest first, with that set's drawing.
function changesSince(set: DecorationSet, drawn: (set: DecorationSet) => ProjectedSet | undefined) {
  const chain: DecorationChange[] = [];
  let at = set;
  while (chain.length < CHANGES) {
    const change = redrawnFrom(at);
    if (!change) return null;
    chain.unshift(change);
    const base = drawn(change.previous);
    if (base) return { chain, base };
    at = change.previous;
  }
  return null;
}

// The canonical ranges the changes drew again, in the document of the last; null when the changes
// do not lead from the drawn set's document to the one drawn now.
function redrawnRanges(
  chain: readonly DecorationChange[],
  from: ProseMirrorNode,
  to: ProseMirrorNode,
) {
  let ranges: Range[] = [];
  let doc = from;
  for (const change of chain) {
    if (change.before !== doc) return null;
    ranges = ranges.map((range) => ({
      from: change.mapping.map(range.from, -1),
      to: change.mapping.map(range.to, 1),
    }));
    ranges.push(...change.redrawn);
    doc = change.doc;
  }
  return doc === to ? ranges : null;
}

// The ranges of the pages a change of theirs replaced, in the document after it.
function pageRanges(mapping: Mapping): Range[] {
  const ranges: Range[] = [];
  mapping.maps.forEach((map, index) => {
    const rest = mapping.slice(index + 1);
    map.forEach((...[, , start, end]) => {
      ranges.push({ from: rest.map(start, -1), to: rest.map(end, 1) });
    });
  });
  return ranges;
}

// A range of the pages as canonical positions, which project back over it; null otherwise.
function onCanonical(map: ProjectionMap, range: Range): Range | null {
  const from = map.toCanonical(range.from, -1);
  const to = map.toCanonical(range.to, 1);
  if (from === null || to === null || from > to) return null;
  const back = { from: map.toProjection(from, -1), to: map.toProjection(to, 1) };
  if (back.from === null || back.to === null) return null;
  return back.from <= range.from && back.to >= range.to ? { from, to } : null;
}

// Decorations each taken once: `find` gives a copy of a decoration for each range it touches.
function distinct(decorations: readonly Decoration[]): Decoration[] {
  const seen = new Map<unknown, Set<string>>();
  return decorations.filter((decoration) => {
    const type = decorationKind(decoration);
    const places = seen.get(type) ?? new Set<string>();
    const place = `${String(decoration.from)}:${String(decoration.to)}`;
    if (places.has(place)) return false;
    seen.set(type, places.add(place));
    return true;
  });
}

// Only inline decorations that draw no deleted block are drawn again in place.
const redrawable = (decoration: Decoration) =>
  isInlineDecoration(decoration) && decorationSpec(decoration).deletedBlock === undefined;

/** Where a set is drawn again: on the pages of a map, from a canonical document. */
interface Redrawing {
  readonly doc: ProseMirrorNode;
  readonly map: ProjectionMap;
  /** How the pages drew each set they drew. */
  readonly drawn: (set: DecorationSet) => ProjectedSet | undefined;
  readonly pages: PagesChanges;
}

/**
 * The set of the canonical document `doc` drawn on the pages of `map` from the drawing of a set
 * before it, changed only where it or the pages changed since; null when that cannot be told, and
 * the set is drawn whole.
 */
export function redrawnOnPages(
  set: DecorationSet,
  { doc, map, drawn, pages }: Redrawing,
): DecorationSet | null {
  const since = changesSince(set, drawn);
  if (!since) return null;
  const ranges = redrawnRanges(since.chain, since.base.doc, doc);
  const mapping = pages.between(since.base.map.projection, map.projection);
  if (!ranges || !mapping) return null;
  const onPages = pageRanges(mapping);
  for (const range of onPages) {
    const canonical = onCanonical(map, range);
    if (!canonical) return null;
    ranges.push(canonical);
  }
  const moved = since.base.set.map(mapping, map.projection);
  const removed: Decoration[] = onPages.flatMap((range) => moved.find(range.from, range.to));
  const found: Decoration[] = [];
  for (const range of ranges) {
    const from = map.toProjection(range.from, -1);
    const to = map.toProjection(range.to, 1);
    if (from === null || to === null) return null;
    removed.push(...moved.find(from, to));
    found.push(...set.find(range.from, range.to));
  }
  const added = distinct(found);
  if (![...removed, ...added].every(redrawable)) return null;
  const drawnAgain = DecorationSet.create(map.canonical, added)
    .map(map.toProjectionMapping(), map.projection)
    .find();
  return moved.remove(removed).add(map.projection, drawnAgain);
}

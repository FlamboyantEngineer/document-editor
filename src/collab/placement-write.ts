// Match an ordinary edit to the shared text it changed. Validate the result by reading it
// back through the same placements as a joining peer. A structural edit must preserve
// the live shared text of every moved block that remains in the document.
import type { Type } from '@y/y';
import type { DeltaBuilderAny } from 'lib0/delta';
import { Fragment, type Node } from 'prosemirror-model';
import { ReplaceStep, Transform } from 'prosemirror-transform';
import { sectionOf } from '../engine/document-sections.js';
import { validId } from '../engine/element-id-counts.js';
import { type Placement, placementOf } from '../engine/placement.js';
import { listDocumentSections } from '../model/index.js';
import { diffFragments } from '../utils/fragment-diff.js';
import { entry, type PlacementEntry, planOf, type RoomPlacement } from './placement-plan.js';
import { translate } from './placement-positions.js';
import { elementPositions, project } from './placement-read.js';
import { readRoomReading, storedOrderAfter } from './room-reading.js';

/** A relocation which would require overwriting a live shared subtree. */
export const placementConflict = Symbol('placement conflict');
function conflict(message: string) {
  return new Error(message, { cause: placementConflict });
}

/** Update text blocks by their unambiguous IDs, leaving the original order intact. */
export function withTextEdits(raw: Node, after: Node): Node {
  const next = elementPositions(after);
  const tr = new Transform(raw);
  for (const [id, { node, pos }] of [...elementPositions(raw)].reverse()) {
    if (!node.isTextblock) continue;
    const updated = next.get(id)?.node;
    if (updated?.isTextblock && !node.eq(updated))
      tr.replaceWith(pos, pos + node.nodeSize, updated);
  }
  return raw.type.create(after.attrs, tr.doc.content);
}

interface Write {
  a: Node;
  b: Node;
  set?: PlacementEntry;
  remove?: readonly PlacementEntry[];
}

function matches(raw: Node, plan: PlacementEntry[], expected: Node) {
  const placed = project(raw, plan);
  return placed.complete && placed.doc.eq(expected);
}

function addMove(
  raw: Node,
  b: Node,
  { plan, move }: { plan: PlacementEntry[]; move: RoomPlacement },
): Write | null {
  const last = plan.at(-1);
  const next = entry(move, (last?.rank ?? 0) + 1);
  if (last && (move.id === last.move.id || move.kind === 'swap')) {
    const earlier = plan.slice(0, -1);
    if (matches(raw, earlier, b)) return { a: raw, b: raw, remove: [last] };
    if (move.kind === 'rows' && last.move.kind === 'rows' && last.move.id === move.id) {
      const set = entry(move, last.rank);
      if (matches(raw, [...earlier, set], b)) return { a: raw, b: raw, set };
    }
  }
  const placed = project(raw, [...plan, next]);
  if (!placed.complete) throw conflict('The move no longer has a unique target.');
  if (placed.doc.eq(b)) return { a: raw, b: raw, set: next };
  const updated = withTextEdits(raw, b);
  if (matches(updated, [...plan, next], b)) return { a: raw, b: updated, set: next };
  return null;
}

function containingSection(doc: Node, id: string) {
  const target = elementPositions(doc).get(id);
  return (
    target &&
    listDocumentSections(doc).find(
      (s) => s.pos < target.pos && target.pos < s.pos + s.node.nodeSize,
    )
  );
}

// Distinct template headers and footers use a real section with an empty body. Its
// shared text stays together with the source body, exactly as for a plain split.
function insertRegionSection(
  raw: Node,
  b: Node,
  { plan, id }: { plan: PlacementEntry[]; id: string },
): Write | null {
  const source = containingSection(raw, id);
  const target = containingSection(b, id);
  if (!source || !target) return null;
  const node = target.node;
  const section = sectionOf(node, {
    attrs: node.attrs,
    content: Fragment.empty,
    keepRegions: true,
  });
  const edited = new Transform(raw).insert(source.pos + source.node.nodeSize, section).doc;
  const next = entry({ kind: 'section', id }, (plan.at(-1)?.rank ?? 0) + 1);
  const visible = project(edited, [...plan, next]);
  return visible.complete && visible.doc.eq(b) ? { a: raw, b: edited, set: next } : null;
}

// If the edit is outside the moved block, map just the changed range back into its
// original shared coordinates. The round trip checks both boundaries.
function translateEdit(
  raw: Node,
  b: Node,
  { plan, kept }: { plan: PlacementEntry[]; kept: PlacementEntry[] },
): Node | null {
  const visible = project(raw, plan).doc;
  const delta = diffFragments(visible.content, b.content);
  if (!delta) return raw.type.create(b.attrs, raw.content);
  const original = translate(visible, raw);
  const from = original(delta.start);
  const to = original(delta.endA);
  if (from === null || to === null || from > to) return null;
  const step = new ReplaceStep(from, to, b.slice(delta.start, delta.endB));
  const after = step.apply(raw).doc;
  if (!after) return null;
  const edited = raw.type.create(b.attrs, after.content);
  return matches(edited, kept, b) ? edited : null;
}

function unplacedRows(raw: Node, b: Node, plan: PlacementEntry[]): Node | null {
  const original = elementPositions(raw);
  const inverse: PlacementEntry[] = [];
  for (const { move, rank } of plan) {
    if (move.kind === 'swap') inverse.unshift(entry(move, rank));
    if (move.kind !== 'rows') continue;
    const order = original.get(move.id)?.node.children.flatMap((row) => validId(row) ?? []);
    if (order) inverse.unshift(entry({ ...move, order }, rank));
  }
  const edited = project(b, inverse);
  return edited.complete && matches(edited.doc, plan, b) ? edited.doc : null;
}

function grow(raw: Node, b: Node, { plan, id }: { plan: PlacementEntry[]; id: string }): Write {
  const next = entry({ kind: 'fit', id }, (plan.at(-1)?.rank ?? 0) + 1);
  const section = elementPositions(raw).get(id);
  const desired = elementPositions(b).get(id);
  if (section && desired) {
    const { node, pos } = section;
    const edited = new Transform(raw).replaceWith(pos, pos + node.nodeSize, desired.node).doc;
    if (matches(edited, [...plan, next], b)) return { a: raw, b: edited, set: next };
  }
  throw conflict('Cannot place layout columns without overwriting shared content.');
}

/** The physical text edit and the changed placement keys. */
function preparePlacement(
  a: Node,
  b: Node,
  { shared, move }: { shared: Type; move?: Placement | undefined },
): Write | null {
  move ??= placementOf(b);
  const current = planOf(shared);
  if (!current && !move) return null;
  const raw = current ? (readRoomReading(a.type.schema, shared)?.physical ?? a) : a;
  const plan = current ?? [];
  if (move) {
    const moved = addMove(raw, b, { plan, move });
    if (moved) return moved;
    if (move.kind === 'columns') return grow(raw, b, { plan, id: move.id });
    if (move.kind === 'split') {
      const split = insertRegionSection(raw, b, { plan, id: move.id });
      if (split) return split;
    }
    throw conflict('The moved content cannot be placed safely.');
  }
  return current ? writeEdit(raw, b, { current, a, shared }) : null;
}

// A move whose target the edit deletes is dropped with it, so a moved table, section or
// layout stays deletable while other moves remain (DOCE-COLLAB-4.9).
function writeEdit(
  raw: Node,
  b: Node,
  { current, a, shared }: { current: PlacementEntry[]; a: Node; shared: Type },
): Write {
  // Typing into the kept reading: the stored order with the typed textblocks, which the moves lay
  // over as `b` (DOCE-COLLAB-4.9).
  const carried = storedOrderAfter(a.type.schema, shared, { a, b });
  if (carried) return { a: raw, b: carried };
  const edited = withTextEdits(raw, b);
  if (matches(edited, current, b)) return { a: raw, b: edited };
  const next = elementPositions(b);
  const kept = current.filter(
    ({ move }) => next.has(move.id) && (move.kind !== 'swap' || next.has(move.other)),
  );
  const remove = current.filter((record) => !kept.includes(record));
  const translated =
    translateEdit(raw, b, { plan: current, kept }) ??
    (remove.length ? null : unplacedRows(raw, b, current));
  if (translated)
    return remove.length ? { a: raw, b: translated, remove } : { a: raw, b: translated };
  if (!kept.length) return { a: raw, b, remove: current };
  throw conflict('The change overlaps a moved block.');
}

/** Write the changed placement attributes and diff the remaining content in its shared order. */
export function writePlacement(
  a: Node,
  b: Node,
  {
    change,
    options,
  }: {
    change: DeltaBuilderAny;
    options: { shared?: Type | undefined; move?: Placement | undefined };
  },
) {
  if (!options.shared || a.type !== a.type.schema.topNodeType) return { a, b };
  const placed = preparePlacement(a, b, { shared: options.shared, move: options.move });
  if (!placed) return { a, b };
  for (const record of placed.remove ?? []) change.deleteAttr(record.key);
  if (placed.set) change.setAttr(placed.set.key, placed.set.move);
  return placed;
}

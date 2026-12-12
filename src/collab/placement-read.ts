// Resolve each relocation against the latest children. No move stores a copy of the text.
import { Fragment, type Node } from 'prosemirror-model';
import { TableMap } from 'prosemirror-tables';
import { Transform } from 'prosemirror-transform';
import { contentOf, footnotesOf, sectionOf } from '../engine/document-sections.js';
import { validId } from '../engine/element-id-counts.js';
import { repairedLayout } from '../engine/layout-overflow.js';
import { reorderTable } from '../engine/table-line-moves.js';
import { type DocumentSection, listDocumentSections } from '../model/index.js';
import {
  type ElementAt,
  findElement,
  identity,
  keepElementIndexesAround,
} from './element-index.js';
import type { PlacementEntry, RoomPlacement } from './placement-plan.js';

type At = ElementAt;

/** Positions keyed by unambiguous element IDs. */
export function elementPositions(doc: Node): Map<string, At> {
  const all = new Map<string, At>();
  const repeated = new Set<string>();
  doc.descendants((node, pos) => {
    if (node.isText) return false;
    const id = identity(node);
    if (!id) return true;
    if (all.has(id)) repeated.add(id);
    all.set(id, { node, pos });
    return true;
  });
  for (const id of repeated) all.delete(id);
  return all;
}

function orderRows(tr: Transform, { node, pos }: At, ids: string[]): boolean {
  if (node.type.spec.tableRole !== 'table') return false;
  const rows = new Map(node.children.map((row, i) => [validId(row), i]));
  if (rows.has(null) || rows.size !== node.childCount) return false;
  // A row deleted since the move drops out of the order; the move keeps the rows left.
  const order = ids.flatMap((id) => rows.get(id) ?? []);
  if (order.length < 2) return true;
  // Keep concurrent additions in their slots.
  const known = new Set(order);
  let next = 0;
  const placed = node.children.map((_, index) =>
    known.has(index) ? (order[next++] ?? index) : index,
  );
  const table = reorderTable(node, 'row', placed);
  if (TableMap.get(table).problems?.length) return false;
  const before = tr.doc;
  tr.replaceWith(pos, pos + node.nodeSize, table);
  // The table holds the same ids as before, so the nodes around it keep their indexes.
  keepElementIndexesAround(before, tr.doc, pos);
  return true;
}

function swap(tr: Transform, one: At, two: At | undefined): boolean {
  if (!two || one.node.type.name !== 'layout_section') return false;
  if (tr.doc.resolve(one.pos).parent !== tr.doc.resolve(two.pos).parent) return false;
  const [first, second] = one.pos < two.pos ? [one, two] : [two, one];
  if (first.pos + first.node.nodeSize !== second.pos) return false;
  tr.replaceWith(first.pos, second.pos + second.node.nodeSize, [second.node, first.node]);
  return true;
}

function destination(
  source: DocumentSection,
  target: DocumentSection | undefined,
  move: Extract<RoomPlacement, { kind: 'split' | 'section' }>,
) {
  if (move.kind === 'split')
    return {
      node: source.node,
      attrs: { sectionName: move.name },
      end: source.pos + source.node.nodeSize,
    };
  if (!target || contentOf(target)?.size !== 0 || footnotesOf(target).size !== 0) return null;
  return { node: target.node, attrs: target.node.attrs, end: target.pos + target.node.nodeSize };
}

function arrangeSections(
  tr: Transform,
  at: At,
  move: Extract<RoomPlacement, { kind: 'join' | 'split' | 'section' }>,
): boolean {
  const sections = listDocumentSections(tr.doc);
  const section = sections.find((s) => at.pos > s.pos && at.pos < s.pos + s.node.nodeSize);
  const content = contentOf(section);
  if (!section || !content) return false;
  const { pos, node } = section;
  const end = pos + node.nodeSize;
  const footnotes = footnotesOf(section);
  if (move.kind === 'join') {
    const previous = sections[section.index - 1];
    const earlier = contentOf(previous);
    if (!previous || !earlier || !content.content.includes(at.node)) return false;
    tr.replaceWith(
      previous.pos,
      end,
      sectionOf(previous.node, {
        attrs: previous.node.attrs,
        keepRegions: true,
        content: earlier.append(content),
        footnotes: footnotesOf(previous).append(footnotes),
      }),
    );
  } else {
    const split = content.content.indexOf(at.node);
    if (split <= 0) return false;
    const before = Fragment.from(content.content.slice(0, split));
    const after = Fragment.from(content.content.slice(split));
    const target = destination(section, sections[section.index + 1], move);
    if (!target) return false;
    tr.replaceWith(pos, target.end, [
      sectionOf(node, { attrs: node.attrs, content: before, footnotes, keepRegions: true }),
      sectionOf(target.node, {
        attrs: target.attrs,
        content: after,
        footnotes,
        keepRegions: true,
      }),
    ]);
  }
  return true;
}

function fitColumns(tr: Transform, { node, pos }: At, preset: string) {
  const sections = repairedLayout(node, preset);
  if (!sections) return false;
  tr.replaceWith(pos, pos + node.nodeSize, sections);
  return true;
}

// Each move finds its targets in the reading the moves before it left, by the index of each node
// (`findElement`), not by a walk of the whole reading.
function apply(tr: Transform, move: RoomPlacement): boolean {
  const found = findElement(tr.doc, move.id);
  if (!found) return false;
  switch (move.kind) {
    case 'rows':
      return orderRows(tr, found, move.order);
    case 'swap':
      return swap(tr, found, findElement(tr.doc, move.other));
    case 'fit':
      return fitColumns(tr, found, String(found.node.attrs.preset));
    case 'columns':
      return fitColumns(tr, found, move.preset);
    case 'join':
    case 'section':
    case 'split':
      return arrangeSections(tr, found, move);
  }
}

/** The room's visible document and whether every named target could be found uniquely. */
export function project(doc: Node, plan: readonly PlacementEntry[]) {
  const tr = new Transform(doc);
  let complete = true;
  for (const { move } of plan) if (!apply(tr, move)) complete = false;
  return { doc: tr.doc, complete, steps: tr.steps };
}

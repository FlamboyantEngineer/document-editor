// An edit under placement records, written place by place. Each place the edit changed in the
// visible reading is mapped back into the shared order on its own, by the stored elements around
// it, so an action that changes two places at once, such as a footnote's marker and its entry, or
// a list wrapped around a block a section break moved, is written as made (DOCE-COLLAB-4.9).
import { Fragment, type Node, Slice } from 'prosemirror-model';
import { ReplaceStep, Transform } from 'prosemirror-transform';
import { validId } from '../engine/element-id-counts.js';
import { idOf, isFootnoteMarker } from '../engine/footnote-model.js';
import { reorderTable } from '../engine/table-line-moves.js';
import { getRegionKind } from '../model/index.js';
import { identity } from './element-index.js';
import { changedPlaces, childrenOf, type Place } from './placement-places.js';
import { elementPositions } from './placement-read.js';

type Positions = ReadonlyMap<string, { readonly node: Node; readonly pos: number }>;

/** A replacement in the shared order. */
interface Change {
  readonly from: number;
  readonly to: number;
  readonly content: Fragment;
}

// Where a visible node is in the shared order: by its own id, or, for a wrapper without one, by its
// first identified descendant at the same offset; null where no node of its type is there.
function storedAt(node: Node, raw: Node, positions: Positions) {
  const start = storedStart(node, positions);
  const found = start !== null && start >= 0 ? raw.nodeAt(start) : null;
  return start !== null && found?.type === node.type ? { from: start, node: found } : null;
}

function storedStart(node: Node, positions: Positions): number | null {
  const id = identity(node);
  if (id) return positions.get(id)?.pos ?? null;
  let inner: { id: string; offset: number } | null = null;
  node.descendants((child, offset) => {
    const found = !inner && !child.isText ? identity(child) : null;
    if (found) inner = { id: found, offset: offset + 1 };
    return !inner;
  });
  const { id: innerId, offset } = inner ?? { id: '', offset: 0 };
  const target = innerId ? positions.get(innerId) : undefined;
  return target ? target.pos - offset : null;
}

/**
 * How a table whose rows a record moved is written: `slots` keeps the record and puts the rows it
 * names back in the stored order, new rows in the places they show at; `order` keeps the stored
 * rows where they are, adds each new row after the row it shows below, and gives the table a record
 * of the order it shows in, as a split of a cell over rows needs its rows side by side.
 */
type RowWriting = 'slots' | 'order';

// A table's rows put back in their stored order: the rows a record names take the places such rows
// hold in the shared order, as the record's reading does the other way, and new rows keep theirs.
function storedRows(table: Node, stored: Node) {
  const index = new Map(table.children.map((row, i) => [validId(row), i]));
  const order = stored.children.flatMap((row) => index.get(validId(row)) ?? []);
  const known = new Set(order);
  let next = 0;
  const placed = table.children.map((_, i) => (known.has(i) ? (order[next++] ?? i) : i));
  return reorderTable(table, 'row', placed);
}

// A table's rows in the stored order with the edit's rows in place, new rows each after the row
// they show below; null when a row has no id to name in a record.
function rowsInPlace(table: Node, stored: Node): { table: Node; order: string[] } | null {
  const shown = table.children.map((row) => validId(row));
  if (shown.some((id) => id === null)) return null;
  const order = shown.filter((id): id is string => id !== null);
  const kept = new Set(order);
  const rows: string[] = stored.children.flatMap((row) => {
    const id = validId(row);
    return id && kept.has(id) ? [id] : [];
  });
  const placed = new Set(rows);
  for (const [index, id] of order.entries()) {
    if (placed.has(id)) continue;
    const above = order[index - 1];
    rows.splice(above === undefined ? 0 : rows.indexOf(above) + 1, 0, id);
    placed.add(id);
  }
  const byId = new Map(table.children.map((row) => [validId(row), row]));
  const children = rows.flatMap((id) => byId.get(id) ?? []);
  return { table: table.type.create(table.attrs, children, table.marks), order };
}

// Where to add a footnote entry to the stored footnotes of a section that shows none: in the order
// the document cites the footnotes, among the entries the other sections show.
function footnoteRegion(place: Place, at: Writing) {
  const section = at.visible.children.find((child) => {
    let holds = false;
    child.descendants((node) => {
      holds ||= node === place.container;
      return !holds;
    });
    return holds;
  });
  let content: Node | null = null;
  section?.descendants((node) => {
    if (!content && getRegionKind(node) === 'content') content = node;
    return !content && !node.isTextblock;
  });
  const block = content ? childrenOf(content).find((child) => identity(child)) : undefined;
  const stored = block ? storedAt(block, at.raw, at.positions) : null;
  if (!stored) return null;
  const $pos = at.raw.resolve(stored.from);
  for (let depth = $pos.depth; depth > 0; depth--) {
    if (getRegionKind($pos.node(depth)) !== 'content') continue;
    const holder = $pos.node(depth - 1);
    let pos = $pos.before(depth - 1) + 1;
    for (const region of childrenOf(holder)) {
      if (getRegionKind(region) === 'footnotes') return { region, pos };
      pos += region.nodeSize;
    }
  }
  return null;
}

function citedOrder(doc: Node) {
  const order = new Map<string, number>();
  doc.descendants((node) => {
    const id = isFootnoteMarker(node) ? idOf(node) : null;
    if (id && !order.has(id)) order.set(id, order.size);
    return true;
  });
  return order;
}

function footnoteChange(place: Place, at: Writing): Change | null {
  if (getRegionKind(place.container) !== 'footnotes' || place.container.childCount) return null;
  const found = footnoteRegion(place, at);
  const first = place.content.firstChild;
  if (!found || !first) return null;
  const order = citedOrder(at.b);
  const rank = (entry: Node) => order.get(idOf(entry) ?? '') ?? Number.MAX_SAFE_INTEGER;
  let pos = found.pos + 1;
  for (const entry of childrenOf(found.region)) {
    if (rank(entry) > rank(first)) break;
    pos += entry.nodeSize;
  }
  return { from: pos, to: pos, content: place.content };
}

interface Writing {
  readonly raw: Node;
  readonly visible: Node;
  readonly b: Node;
  readonly positions: Positions;
  readonly rows: RowWriting;
  /** The order each table written in `order` shows its rows in, by the table's id. */
  readonly orders: Map<string, string[]>;
}

// What a table whose rows a record moved becomes in the shared order.
function tableChange(place: Place, stored: Node, at: Writing): Fragment | null {
  const table = place.table;
  if (!table) return place.content;
  if (at.rows === 'slots') return Fragment.from(storedRows(table, stored));
  const id = validId(table);
  const written = id ? rowsInPlace(table, stored) : null;
  if (!id || !written) return null;
  at.orders.set(id, written.order);
  return Fragment.from(written.table);
}

// A change inside one textblock, where the stored block holds what the visible one does.
function textChange(place: Place, text: { from: number; to: number }, at: Writing): Change | null {
  const block = storedAt(place.container, at.raw, at.positions);
  if (!block?.node.content.eq(place.container.content)) return null;
  const start = block.from + 1;
  return { from: start + text.from, to: start + text.to, content: place.content };
}

// Children replaced where they are the same stored children, in the same order, in one container.
function replacedChange(place: Place, [first, last]: [Node, Node], at: Writing): Change | null {
  const start = storedAt(first, at.raw, at.positions);
  const end = storedAt(last, at.raw, at.positions);
  if (!start || !end) return null;
  const to = end.from + end.node.nodeSize;
  const $from = at.raw.resolve(start.from);
  if ($from.parent !== at.raw.resolve(to).parent) return null;
  const offset = $from.parentOffset;
  const stored = $from.parent.content.cut(offset, offset + (to - start.from));
  if (stored.childCount !== place.replaced.length) return null;
  const same = place.replaced.every((node, i) =>
    place.table ? identity(node) === identity(stored.child(i)) : node.eq(stored.child(i)),
  );
  if (!same) return null;
  const content = tableChange(place, start.node, at);
  return content && { from: start.from, to, content };
}

// Children added where the stored children beside them meet, or into an empty container.
function insertChange(place: Place, at: Writing): Change | null {
  const { raw, positions } = at;
  const after = place.after && storedAt(place.after, raw, positions);
  const before = place.before && storedAt(place.before, raw, positions);
  const end = before ? before.from + before.node.nodeSize : null;
  if (after && end !== null && after.from !== end) return null;
  const pos = after?.from ?? end;
  if (pos !== null) return { from: pos, to: pos, content: place.content };
  const container = storedAt(place.container, raw, positions);
  if (container?.node.childCount === 0)
    return { from: container.from + 1, to: container.from + 1, content: place.content };
  return footnoteChange(place, at);
}

function storedChange(place: Place, at: Writing): Change | null {
  if (place.text) return textChange(place, place.text, at);
  const first = place.replaced[0];
  const last = place.replaced.at(-1);
  return first && last ? replacedChange(place, [first, last], at) : insertChange(place, at);
}

/**
 * The shared order with an edit written into it place by place, so that the records' reading of it
 * is `b`, and the row order of each table written in `order`; null when a place the edit changed
 * cannot be found in the shared order on its own.
 */
export function writeByPlaces(
  raw: Node,
  {
    visible,
    b,
    movedRows,
    rows,
  }: { visible: Node; b: Node; movedRows: (id: string) => boolean; rows: RowWriting },
): { doc: Node; orders: ReadonlyMap<string, string[]> } | null {
  const out = changedPlaces(visible, b, (table) => {
    const id = validId(table);
    return id !== null && movedRows(id);
  });
  const at: Writing = {
    raw,
    visible,
    b,
    positions: elementPositions(raw),
    rows,
    orders: new Map(),
  };
  const changes: Change[] = [];
  for (const place of out) {
    const change = storedChange(place, at);
    if (!change) return null;
    changes.push(change);
  }
  changes.sort((x, y) => y.from - x.from || y.to - x.to);
  const tr = new Transform(raw);
  let limit = raw.content.size;
  for (const { from, to, content } of changes) {
    if (to > limit) return null;
    if (tr.maybeStep(new ReplaceStep(from, to, new Slice(content, 0, 0))).failed) return null;
    limit = from;
  }
  return { doc: raw.type.create(b.attrs, tr.doc.content), orders: at.orders };
}

// Keeping each footnote's marker and entry together after a change: one entry per marker, in its
// page's footnote area, a new one before those cited after it. A cut entry's text is kept, so a
// pasted marker gets it back, and a copied marker becomes a footnote of its own with a copy of the
// text.

import { Fragment, type Node as ProseMirrorNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { Mapping } from 'prosemirror-transform';
import { regionKind } from '../model/index.js';
import { footnoteAreaAt, idOf, isFootnoteMarker, listFootnotes } from './footnote-model.js';

/** What a reconcile reads besides the document. */
interface FootnoteReconcileContext {
  /** The document before the changes, and the changes, to tell an original marker from a copy. */
  readonly before: ProseMirrorNode;
  readonly transactions: readonly Transaction[];
  /** The text of entries cut earlier, by footnote id. */
  readonly bodies: ReadonlyMap<string, Fragment>;
  readonly newId: () => string;
}

interface Placed {
  readonly id: string;
  readonly pos: number;
  readonly node: ProseMirrorNode;
  /** Where its section starts. */
  readonly section: number;
}

interface Scan {
  readonly markers: Placed[];
  readonly entries: Map<string, Placed[]>;
  readonly areas: { readonly pos: number; readonly node: ProseMirrorNode }[];
}

// The pending split or join a marker's block belongs to, and how: struck or inserted.
function splitOf(parent: ProseMirrorNode | null): { id: string; kind: unknown } | null {
  const id: unknown = parent?.attrs.suggestionSplitId;
  return typeof id === 'string' && id ? { id, kind: parent?.attrs.suggestionSplitKind } : null;
}

// Leaves out the markers a pending split or join copied into the blocks it inserts: a marker there
// whose footnote the split's struck block cites too is that footnote's marker, read in the struck
// block while the split is pending (DOCE-SUGGESTIONS-1.4), not a copy with a footnote of its own.
function withoutSplitCopies(markers: { placed: Placed; parent: ProseMirrorNode | null }[]) {
  const struck = new Set<string>();
  for (const { placed, parent } of markers) {
    const split = splitOf(parent);
    if (split?.kind === 'deletion') struck.add(`${split.id}\n${placed.id}`);
  }
  return markers
    .filter(({ placed, parent }) => {
      const split = splitOf(parent);
      return split?.kind !== 'insertion' || !struck.has(`${split.id}\n${placed.id}`);
    })
    .map(({ placed }) => placed);
}

// Every marker and entry in document order, each with its section, and every footnote area, in
// one walk.
function scan(doc: ProseMirrorNode): Scan {
  const found: Scan = { markers: [], entries: new Map(), areas: [] };
  const markers: { placed: Placed; parent: ProseMirrorNode | null }[] = [];
  let section = 0;
  doc.descendants((node, pos, parent) => {
    if (parent === doc) section = pos;
    if (regionKind(node) === 'footnotes') found.areas.push({ pos, node });
    const id = idOf(node);
    if (isFootnoteMarker(node) && id) markers.push({ placed: { id, pos, node, section }, parent });
    if (node.type.name === 'footnote_entry' && id)
      found.entries.set(id, [...(found.entries.get(id) ?? []), { id, pos, node, section }]);
    return true;
  });
  found.markers.push(...withoutSplitCopies(markers));
  return found;
}

// The markers of each id that were there before the changes: those at an old marker's place, or the
// first when none is. Two markers that already cited one footnote before the changes, as two
// writers' changes at once can leave them, both stay its markers, so every editor reads them alike.
function originalMarkers(scanned: Scan, context: FootnoteReconcileContext): Set<Placed> {
  const counts = new Map<string, number>();
  for (const marker of scanned.markers) counts.set(marker.id, (counts.get(marker.id) ?? 0) + 1);
  const keep = new Set<Placed>();
  const repeated = new Set([...counts].filter(([, count]) => count > 1).map(([id]) => id));
  const old = repeated.size ? scan(context.before).markers : [];
  const mapping = new Mapping();
  for (const tr of context.transactions) mapping.appendMapping(tr.mapping);
  for (const id of new Set(scanned.markers.map((marker) => marker.id))) {
    const same = scanned.markers.filter((marker) => marker.id === id);
    const places = new Set(
      old.filter((each) => each.id === id).map((each) => mapping.map(each.pos, 1)),
    );
    const kept = same.filter((marker) => places.has(marker.pos));
    for (const marker of kept.length ? kept : same.slice(0, 1)) keep.add(marker);
  }
  return keep;
}

interface Missing {
  readonly id: string;
  readonly area: number | null;
  readonly body: Fragment;
}

/** What ranking the markers finds. */
interface Ranked {
  /** Each cited footnote's rank, by id. */
  readonly ranks: Map<string, number>;
  /** The footnotes whose entry is in its marker's section, where it stays. */
  readonly settled: Set<string>;
  /** The entries to make: a marker's that has none, or has it in another section. */
  readonly missing: Missing[];
  /** The footnotes whose entry stays without a marker, as it came (`strandedEntries`). */
  readonly stranded: ReadonlySet<string>;
}

// Each marker's rank, a new id for each copied one, and the entries the markers lack where they
// are: a marker moved to another section takes its entry, with its text, along.
function rankMarkers(tr: Transaction, scanned: Scan, context: FootnoteReconcileContext): Ranked {
  const originals = originalMarkers(scanned, context);
  const ranked = {
    ranks: new Map<string, number>(),
    settled: new Set<string>(),
    missing: [] as Missing[],
  };
  for (const marker of scanned.markers) {
    const entry = scanned.entries.get(marker.id)?.[0];
    const id = originals.has(marker) ? marker.id : context.newId();
    if (id !== marker.id)
      tr.setNodeMarkup(marker.pos, undefined, { ...marker.node.attrs, footnoteId: id });
    if (!ranked.ranks.has(id)) ranked.ranks.set(id, ranked.ranks.size);
    if (id === marker.id && entry?.section === marker.section) {
      ranked.settled.add(id);
      continue;
    }
    const body = entry?.node.content ?? context.bodies.get(marker.id) ?? Fragment.empty;
    ranked.missing.push({ id, area: footnoteAreaAt(tr.doc, marker.pos), body });
  }
  return { ...ranked, stranded: strandedEntries(scanned, ranked.ranks, context.before) };
}

// The entries with text that had no marker before the changes either, as an entry whose marker
// another writer's change took at the same moment arrives (DOCE-FOOTNOTES-1.9): the writer's own
// change did not take its marker, so it does not take the entry and its text; only an empty one goes.
function strandedEntries(
  scanned: Scan,
  ranks: ReadonlyMap<string, number>,
  before: ProseMirrorNode,
): Set<string> {
  const unmarked = [...scanned.entries].filter(
    ([id, entries]) => !ranks.has(id) && entries[0]?.node.content.size,
  );
  if (!unmarked.length) return new Set();
  const old = listFootnotes(before);
  return new Set(unmarked.filter(([id]) => old.get(id)?.marker === null).map(([id]) => id));
}

// A footnote area's entries: the first entry of each footnote cited in its section, in the order
// they stand, and each missing one before the first entry of a footnote cited after it. Entries in
// place are not put in marker order again: two writers' footnotes added at once can leave them out
// of it, and each writer moving the same entry at the same moment would add a copy of it to the
// room. The pages list a page's entries in the order they are cited (DOCE-PAGINATION-7.2).
function areaContent(
  area: Scan['areas'][number],
  { scanned, ranked }: { scanned: Scan; ranked: Ranked },
): Fragment {
  const { ranks, settled, missing, stranded } = ranked;
  const listed: ProseMirrorNode[] = [];
  area.node.forEach((entry, offset) => {
    const id = idOf(entry);
    const first = id ? scanned.entries.get(id)?.[0] : undefined;
    const stays = id && (settled.has(id) || stranded.has(id));
    if (stays && first?.pos === area.pos + 1 + offset) listed.push(entry);
  });
  const entryType = area.node.type.schema.nodes.footnote_entry;
  const rank = (id: string | null) => ranks.get(id ?? '') ?? ranks.size;
  for (const add of missing.filter((item) => item.area === area.pos)) {
    const after = listed.findIndex((node) => rank(idOf(node)) > rank(add.id));
    const entry = entryType?.create({ footnoteId: add.id }, add.body);
    if (entry) listed.splice(after < 0 ? listed.length : after, 0, entry);
  }
  return Fragment.from(listed);
}

/**
 * Puts the footnotes back in order: an entry whose marker the changes took is removed and its text
 * kept, an entry with text that came without a marker stays where it is (DOCE-FOOTNOTES-1.9), a
 * marker with no entry gets one (with its kept text, if any) before the entries of footnotes cited
 * after it, a marker in another section than its entry takes the entry there with its text, a
 * copied marker gets a new id and a copy of the text, an entry repeated for one id is removed, and
 * the entries in place keep their order. Returns whether it changed the document, and the text it
 * kept.
 */
export function reconcileFootnotes(
  tr: Transaction,
  context: FootnoteReconcileContext,
): { readonly changed: boolean; readonly kept: Map<string, Fragment> } {
  const scanned = scan(tr.doc);
  const ranked = rankMarkers(tr, scanned, context);
  const kept = new Map<string, Fragment>();
  for (const [id, entries] of scanned.entries) {
    if (!ranked.ranks.has(id) && !ranked.stranded.has(id) && entries[0])
      kept.set(id, entries[0].node.content);
  }
  let changed = tr.docChanged;
  for (const area of [...scanned.areas].reverse()) {
    const content = areaContent(area, { scanned, ranked });
    if (content.eq(area.node.content)) continue;
    tr.replaceWith(area.pos + 1, area.pos + area.node.nodeSize - 1, content);
    changed = true;
  }
  return { changed, kept };
}

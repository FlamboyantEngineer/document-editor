// The canonical state's decorations, drawn on the pages. Plugins that decorate (search, proofing,
// comments, changes) run on the canonical state, where every edit is made; the projection draws
// what they draw, mapped onto its pages. A decoration on content the page transform drops, such
// as a repeated header row's copy, is not drawn there.

import type { Node } from 'prosemirror-model';
import { type EditorState, Plugin } from 'prosemirror-state';
import { Decoration, type DecorationAttrs, DecorationSet } from 'prosemirror-view';
import { bodySelectionViewKey } from '../engine/body-selection-view.js';
import { contentsDecorations, contentsKey } from '../engine/contents.js';
import { footnoteNumbersKey } from '../engine/footnote-numbers.js';
import { withReservedWords } from './inserted-reserved.js';
import type { PageMap } from './page-map.js';
import type { ProjectionMap } from './projection-map.js';
import {
  createPagesChanges,
  type PagesChanges,
  type ProjectedSet,
  redrawnOnPages,
} from './redrawn-decorations.js';

/** What the drawn decorations read: the canonical state and the map onto the projection. */
export interface DecorationSource {
  canonical(): EditorState;
  map(): ProjectionMap;
  /** The pages of this projection, for the page numbers in its contents lists. */
  pages?(): PageMap;
}

// These decorations are built from the projected pages, which can split a canonical body.
const drawnOnPages: ReadonlySet<Plugin['spec']['key']> = new Set([
  footnoteNumbersKey,
  bodySelectionViewKey,
]);

// Each canonical set as mapped onto one projection map, so an unchanged set maps once.
const mapped = new WeakMap<DecorationSet, ProjectedSet>();

// What ProseMirror keeps of a decoration and does not type: whether it is inline, and its attributes.
interface DecorationParts {
  readonly inline: boolean;
  readonly type: { readonly attrs?: DecorationAttrs };
}

function isNodeDecoration(decoration: Decoration): boolean {
  const { inline, type } = decoration as unknown as DecorationParts;
  return !inline && type.attrs !== undefined && decoration.from < decoration.to;
}

const drawsDeletedBlock = (spec: { deletedBlock?: unknown }) => spec.deletedBlock !== undefined;

const nodeDecorations = (set: DecorationSet) => set.find().filter(isNodeDecoration).length;

// A node decoration on a block the pages split: drawn on each part, since mapped it would span
// both parts and the page chrome between them, which is no single node, and so be drawn on none.
function splitParts(decoration: Decoration, map: ProjectionMap): Decoration[] {
  if (!isNodeDecoration(decoration)) return [];
  const { type } = decoration as unknown as DecorationParts;
  const from = map.toProjection(decoration.from, 1);
  const to = map.toProjection(decoration.to, -1);
  const doc = map.projection;
  const first = from === null ? null : doc.nodeAt(from);
  if (from === null || to === null || !first || first.isLeaf || from + first.nodeSize >= to) {
    return [];
  }
  const depth = doc.resolve(from).depth;
  const parts: Decoration[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type !== first.type || doc.resolve(pos).depth !== depth) return true;
    const inside = map.toCanonical(pos + 1);
    const continues = inside !== null && inside > decoration.from && inside < decoration.to;
    if (continues && pos + node.nodeSize <= to) {
      parts.push(Decoration.node(pos, pos + node.nodeSize, type.attrs ?? {}, decoration.spec));
    }
    return false;
  });
  return parts;
}

// The parts of a leaf block the pages split, such as a list of contents: the first, where the
// block maps to, and each after it of its type, in the same kind of region, that maps to no
// canonical content, only to the block's end. Page chrome between the parts is passed over, and
// looking stops at the first block of that kind of region that holds canonical content after it.
function leafParts(decoration: Decoration, map: ProjectionMap): Decoration[] {
  const { type } = decoration as unknown as DecorationParts;
  const doc = map.projection;
  const pos = map.toProjection(decoration.from, 1);
  const node = pos === null ? null : doc.nodeAt(pos);
  if (pos === null || !node?.isLeaf) return [];
  const first = { pos, node, at: doc.resolve(pos) };
  const part = (pos: number) =>
    Decoration.node(pos, pos + first.node.nodeSize, type.attrs ?? {}, decoration.spec);
  const parts = [part(first.pos)];
  let done = false;
  doc.nodesBetween(first.pos + first.node.nodeSize, doc.content.size, (node, pos, parent) => {
    if (done) return false;
    if (parent?.type !== first.at.parent.type) return doc.resolve(pos).depth < first.at.depth;
    const end = map.toCanonical(pos + node.nodeSize, -1);
    const onlyEnd = map.toCanonical(pos, 1) === decoration.to && end === decoration.to;
    if (node.type === first.node.type && onlyEnd) parts.push(part(pos));
    else done = true;
    return false;
  });
  return parts.length > 1 ? parts : [];
}

// The regions each page of a section repeats, which the canonical document holds once.
const REPEATED_REGIONS: ReadonlySet<string> = new Set(['page_header', 'page_footer']);

// The canonical document's headers and footers that hold blocks: each one's section, type and the
// positions of its content, found once for each document.
interface RegionRange {
  readonly section: number;
  readonly region: string;
  readonly from: number;
  readonly to: number;
}

const rangesByDoc = new WeakMap<Node, readonly RegionRange[]>();

function regionRanges(doc: Node): readonly RegionRange[] {
  const known = rangesByDoc.get(doc);
  if (known) return known;
  const ranges: RegionRange[] = [];
  doc.forEach((section, sectionOffset, index) => {
    section.forEach((page, pageOffset) => {
      page.forEach((region, regionOffset) => {
        if (!REPEATED_REGIONS.has(region.type.name) || !region.childCount) return;
        const from = sectionOffset + pageOffset + regionOffset + 3;
        const range = { section: index, region: region.type.name, from };
        ranges.push({ ...range, to: from + region.content.size });
      });
    });
  });
  rangesByDoc.set(doc, ranges);
  return ranges;
}

// Where a canonical position stands in a header or footer: its section, its region's type and its
// offset in the region; null elsewhere.
function regionPlace(doc: Node, pos: number) {
  const range = regionRanges(doc).find((each) => pos >= each.from && pos < each.to);
  return range ? { section: range.section, region: range.region, offset: pos - range.from } : null;
}

// A node decoration in a header or footer, drawn on that block in every page's copy of the region,
// as the pages repeat it: mapped, it lands on one page's copy alone.
function regionCopies(decoration: Decoration, map: ProjectionMap): Decoration[] {
  if (!isNodeDecoration(decoration)) return [];
  const place = regionPlace(map.canonical, decoration.from);
  if (!place || place.section >= map.projection.childCount) return [];
  const { type } = decoration as unknown as DecorationParts;
  const size = decoration.to - decoration.from;
  let start = 0;
  for (let index = 0; index < place.section; index += 1) {
    start += map.projection.child(index).nodeSize;
  }
  const copies: Decoration[] = [];
  map.projection.child(place.section).forEach((page, pageOffset) => {
    page.forEach((region, regionOffset) => {
      if (region.type.name !== place.region) return;
      const from = start + pageOffset + regionOffset + 3 + place.offset;
      if (map.projection.nodeAt(from)?.nodeSize !== size) return;
      copies.push(Decoration.node(from, from + size, type.attrs ?? {}, decoration.spec));
    });
  });
  return copies;
}

// Where a canonical set is drawn: on the pages of a map, from a canonical document.
interface Drawing {
  readonly doc: Node;
  readonly map: ProjectionMap;
  readonly pages: PagesChanges;
}

function onProjection(set: DecorationSet, { doc, map, pages }: Drawing): DecorationSet {
  const cached = mapped.get(set);
  if (cached?.map === map) return cached.set;
  const drawn = (each: DecorationSet) => mapped.get(each);
  const redrawn = redrawnOnPages(set, { doc, map, drawn, pages });
  if (redrawn) {
    mapped.set(set, { doc, map, set: redrawn });
    return redrawn;
  }
  let moved = set.map(map.toProjectionMapping(), map.projection);
  // Deleted blocks drawn between blocks are laid out on the pages as copies of their own.
  const deletedBlocks = moved.find(undefined, undefined, drawsDeletedBlock);
  if (deletedBlocks.length) moved = moved.remove(deletedBlocks);
  // Only a node decoration the mapping dropped is looked for on the parts of a split block.
  const dropped = nodeDecorations(moved) < nodeDecorations(set);
  const split = dropped ? set.find().flatMap((decoration) => splitParts(decoration, map)) : [];
  // A leaf block maps onto its first part alone, so each leaf's decoration is looked for on the
  // parts after it, and drawn on every part; a block in a header or footer, on every page's copy.
  for (const decoration of set.find()) {
    const copies = regionCopies(decoration, map);
    if (copies.length) {
      const { type } = decoration as unknown as DecorationParts;
      const same = (each: Decoration) => (each as unknown as DecorationParts).type === type;
      moved = moved.remove(moved.find().filter(same));
      split.push(...copies);
      continue;
    }
    if (!isNodeDecoration(decoration) || decoration.to - decoration.from !== 1) continue;
    const parts = leafParts(decoration, map);
    if (!parts.length) continue;
    const at = parts[0]?.from;
    moved = moved.remove(
      moved.find(at, at).filter((each) => each.from === at && each.spec === decoration.spec),
    );
    split.push(...parts);
  }
  const projected = split.length > 0 ? moved.add(map.projection, split) : moved;
  mapped.set(set, { doc, map, set: projected });
  return projected;
}

// The sets drawn last and the set they made, kept while the same sets are drawn on the same pages.
interface Merged {
  readonly doc: EditorState['doc'];
  readonly sets: readonly DecorationSet[];
  readonly set: DecorationSet;
}

const sameSets = (left: readonly DecorationSet[], right: readonly DecorationSet[]) =>
  left.length === right.length && left.every((set, index) => set === right[index]);

/**
 * A projection plugin that draws every decoration the canonical state's plugins draw. The sets are
 * merged again only when one of them or the pages change, not for each state of the pages, such as
 * a selection's (DOCE-PAGINATION-7.13).
 */
export function canonicalDecorations(source: DecorationSource): Plugin {
  let merged: Merged | null = null;
  const pages = createPagesChanges();
  return new Plugin({
    // The pages' changes, so a set drawn on them before can follow them (`redrawnOnPages`).
    state: {
      init: () => null,
      apply: (tr) => {
        pages.note(tr);
        return null;
      },
    },
    props: {
      decorations(state) {
        const map = source.map();
        if (state.doc !== map.projection) return null;
        const canonical = source.canonical();
        const sets: DecorationSet[] = [];
        for (const plugin of canonical.plugins) {
          // The pages number their own footnotes and draw each selected body on its own page.
          if (drawnOnPages.has(plugin.spec.key)) continue;
          const set =
            plugin.spec.key === contentsKey && source.pages
              ? contentsDecorations(canonical, source.pages())
              : plugin.props.decorations?.call(plugin, canonical);
          if (set instanceof DecorationSet && set !== DecorationSet.empty) {
            sets.push(onProjection(set, { doc: canonical.doc, map, pages }));
          }
        }
        if (sets.length === 0) return null;
        // A word drawn in a text block draws the clusters the engine reserves in their boxes.
        if (sets.length === 1) return withReservedWords(state, sets[0] ?? DecorationSet.empty);
        if (merged?.doc === state.doc && sameSets(merged.sets, sets))
          return withReservedWords(state, merged.set);
        const set = DecorationSet.create(
          state.doc,
          sets.flatMap((each) => each.find()),
        );
        merged = { doc: state.doc, sets, set };
        return withReservedWords(state, set);
      },
    },
  });
}

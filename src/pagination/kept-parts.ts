// The table rows and cells and the list items that hold only text, kept by node while the engine measures the
// top-level block holding them under the same key (DOCE-PAGINATION-11.17). A keystroke in one cell
// of a long table makes a new table node whose other cells are the nodes they were: each takes the
// height it was laid out at, so measuring the table follows the cell typed in, not its length. A
// part is kept only while a top-level block is measured, never while its lines are recorded, and
// only when it holds paragraphs of text alone: no atom, object or math, whose layout tells the engine more than
// the part's height.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { BlockGeometry, CellGeometry, KeptParts } from '../layout-engine/blocks/types.js';

/** A part's layout and the key it was laid out at. */
interface Kept<Laid> {
  readonly key: string;
  readonly laid: Laid;
}

// Whether a node holds paragraphs of text alone, at any depth, kept by node: nodes do not change.
// A heading is left out: its number is drawn in its text.
const textOnly = new WeakMap<ProseMirrorNode, boolean>();

function holdsTextOnly(node: ProseMirrorNode): boolean {
  const known = textOnly.get(node);
  if (known !== undefined) return known;
  let only = node.childCount > 0;
  node.forEach((child) => {
    if (!only) return;
    if (child.type.name === 'paragraph') child.forEach((inline) => (only &&= inline.isText));
    else only = !child.isTextblock && !child.isLeaf && holdsTextOnly(child);
  });
  textOnly.set(node, only);
  return only;
}

// Whether a layout can be kept: one the engine could not lay out is laid out again each time.
const isCellKept = (laid: CellGeometry) => !('ok' in laid) || laid.ok;
const isBlockKept = (laid: BlockGeometry) => laid.ok;

/** The parts kept, the block they are kept under while it is measured, and the reset. */
export function createKeptParts() {
  let cells = new WeakMap<ProseMirrorNode, Kept<CellGeometry>>();
  let rows = new WeakMap<ProseMirrorNode, Kept<CellGeometry>>();
  let items = new WeakMap<ProseMirrorNode, Kept<BlockGeometry>>();
  // The key of the top-level block measured now; null while none is.
  let within: string | null = null;
  const keeping =
    <Laid>(kept: () => WeakMap<ProseMirrorNode, Kept<Laid>>, isKept: (laid: Laid) => boolean) =>
    (node: ProseMirrorNode, place: string, lay: () => Laid): Laid => {
      if (within === null || !holdsTextOnly(node)) return lay();
      const key = `${within}|${place}`;
      const found = kept().get(node);
      if (found?.key === key) return found.laid;
      const laid = lay();
      if (isKept(laid)) kept().set(node, { key, laid });
      return laid;
    };
  const parts: KeptParts = {
    cell: keeping(() => cells, isCellKept),
    row: keeping(() => rows, isCellKept),
    item: keeping(() => items, isBlockKept),
  };
  return {
    parts,
    /** Measures a top-level block whose key is `key`, keeping the parts it holds under it. */
    measuring: <T>(key: string, lay: () => T): T => {
      const outer = within;
      within = key;
      try {
        return lay();
      } finally {
        within = outer;
      }
    },
    forget: () => {
      cells = new WeakMap();
      rows = new WeakMap();
      items = new WeakMap();
    },
  };
}

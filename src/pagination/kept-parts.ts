// The table rows and cells and the list items that hold only text, kept by node while the engine measures the
// top-level block holding them under the same key (DOCE-PAGINATION-11.17). A keystroke in one cell
// of a long table makes a new table node whose other cells are the nodes they were: each takes the
// height it was laid out at, so measuring the table follows the cell typed in, not its length. A
// part is kept only while a top-level block is measured, never while its lines are recorded, and
// only when it holds paragraphs of text alone: no atom, object or math, whose layout tells the engine more than
// the part's height.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { BlockGeometry, CellGeometry, KeptParts } from '../layout-engine/blocks/types.js';
import type { LineRecording } from './numbered-text.js';
import type { DrawnLines } from './text-engine-types.js';

/** A part's layout and the key it was laid out at. */
interface Kept<Laid> {
  readonly within: string;
  readonly place: string;
  readonly laid: Laid;
  /** The lines its text blocks drew, when it was laid out for a container's drawn lines. */
  readonly lines?: ReadonlyMap<ProseMirrorNode, DrawnLines> | undefined;
}

/** The parts kept for one use: measuring blocks, or recording a container's drawn lines. */
interface KeptMaps {
  cells: WeakMap<ProseMirrorNode, Kept<CellGeometry>>;
  rows: WeakMap<ProseMirrorNode, Kept<CellGeometry>>;
  items: WeakMap<ProseMirrorNode, Kept<BlockGeometry>>;
}

const keptMaps = (): KeptMaps => ({
  cells: new WeakMap(),
  rows: new WeakMap(),
  items: new WeakMap(),
});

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

/**
 * The parts kept, the block they are kept under while it is measured, and the reset. While a
 * container's drawn lines are recorded, its parts are kept apart, with the lines they drew, and
 * a kept part writes its lines into the recording again.
 */
export function createKeptParts(recording: Pick<LineRecording, 'recording' | 'capture' | 'note'>) {
  let measured = keptMaps();
  let recorded = keptMaps();
  // The key of the top-level block or container laid out now; null while none is.
  let within: string | null = null;
  // One string for each key seen, so keys compare as the same string, not letter by letter.
  let strings = new Map<string, string>();
  const interned = (key: string) => {
    const found = strings.get(key);
    if (found !== undefined) return found;
    if (strings.size > 1000) strings = new Map();
    strings.set(key, key);
    return key;
  };
  const keeping =
    <Laid>(
      kept: (maps: KeptMaps) => WeakMap<ProseMirrorNode, Kept<Laid>>,
      isKept: (laid: Laid) => boolean,
    ) =>
    (node: ProseMirrorNode, place: string, lay: () => Laid): Laid => {
      if (within === null || !holdsTextOnly(node)) return lay();
      const drawing = recording.recording() !== null;
      const maps = kept(drawing ? recorded : measured);
      // Compared apart, not joined, and as the one string kept for each key: a long table asks once
      // for each row, and the block's key is long.
      const at = interned(place);
      const found = maps.get(node);
      if (found?.within === within && found.place === at) {
        if (found.lines) recording.note(found.lines);
        return found.laid;
      }
      const { laid, lines } = drawing ? recording.capture(lay) : { laid: lay(), lines: undefined };
      if (isKept(laid)) maps.set(node, { within, place: at, laid, lines });
      return laid;
    };
  const parts: KeptParts = {
    cell: keeping((maps) => maps.cells, isCellKept),
    row: keeping((maps) => maps.rows, isCellKept),
    item: keeping((maps) => maps.items, isBlockKept),
  };
  return {
    parts,
    /** Lays out a top-level block or a container whose key is `key`, keeping the parts it holds under it. */
    measuring: <T>(key: string, lay: () => T): T => {
      const outer = within;
      within = interned(key);
      try {
        return lay();
      } finally {
        within = outer;
      }
    },
    forget: () => {
      strings = new Map();
      measured = keptMaps();
      recorded = keptMaps();
    },
  };
}

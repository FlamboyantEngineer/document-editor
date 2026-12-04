// Reserved boxes: text the engine cannot measure reliably, such as a cluster no served font draws
// (the browser draws it from a system font whose width nothing predicts), takes a fixed width
// that the measurer and every renderer agree on. The measurer gives the cluster that width, the
// line table lists where such clusters are, and the pages, the viewer and print draw each one's
// real glyph centred in a box of exactly that width, so the layout never depends on the fallback.

import { graphemeSegmenter } from '../utils/segmentation.js';
import type { textWidth } from './metrics.js';
import type { TextRun } from './runs.js';

/** A cluster drawn in a box of a fixed width, by content offset in its block. */
export interface ReservedBox {
  readonly from: number;
  readonly to: number;
  /** The box's width in CSS pixels at a zoom of 1. */
  readonly width: number;
}

/**
 * The width a grapheme cluster in a CSS font gets when it cannot be measured reliably; null when
 * it can. The measurer and the layout engine ask the same function, so they agree by construction.
 * `none`, when given, tells without segmenting a text that none of its clusters takes a box; false
 * when it cannot tell, and the text's clusters are asked one by one.
 */
export interface ReserveCluster {
  (cluster: string, font: string): number | null;
  readonly none?: ((text: string, font: string) => boolean) | undefined;
}

/** The width a cluster no served face draws takes, in ems of its font size. */
export const UNSERVED_CLUSTER_EMS = 1;

interface ClusterPlace {
  readonly offset: number;
  readonly font: string;
  readonly reserve: ReserveCluster;
}

/** The reserved clusters in source order. A caller drawing a whole atom can stop at the first. */
export function* reservedClusters(
  text: string,
  { offset, font, reserve }: ClusterPlace,
): Generator<ReservedBox> {
  if (reserve.none?.(text, font)) return;
  for (const { segment, index } of graphemeSegmenter().segment(text)) {
    const width = reserve(segment, font);
    if (width !== null) yield { from: offset + index, to: offset + index + segment.length, width };
  }
}

/** The reserved boxes of a text at a content offset, in one font. */
export function reservedBoxes(text: string, place: ClusterPlace): ReservedBox[] {
  return Array.from(reservedClusters(text, place));
}

// The clusters of a block's text items that take a reserved width, a citation's identifiers
// included; inserted words are not the block's content, so they are left out: an inserted word's
// element draws its own boxes (`insertedReserved`, DOCE-PAGINATION-12.4). A text atom or stored variable
// that holds such a cluster is drawn in one element the page cannot reach inside, so the box is
// the whole node, at the width its text takes.
export function reservedRunBoxes(
  runs: readonly TextRun[],
  reserve: ReserveCluster,
  width: typeof textWidth,
): ReservedBox[] {
  const boxes: ReservedBox[] = [];
  for (const run of runs)
    run.items.forEach((item, index) => {
      const offset = run.offsets[index] ?? -1;
      const inserted = (run.sides[index] ?? null) !== null;
      if (offset < 0 || inserted || !('font' in item)) return;
      const size = run.nodes[index] ?? null;
      const own = reservedClusters(item.text, { offset, font: item.font, reserve });
      if (size === null) {
        for (const box of own) boxes.push(box);
      } else if (!own.next().done)
        boxes.push({ from: offset, to: offset + size, width: width(item.text, item.font) });
    });
  return boxes;
}

// Per code unit: 0 unknown, 1 a cluster of its own beside any other such unit, 2 not.
const alone = new Uint8Array(0x1_00_00);

/**
 * Whether a UTF-16 code unit is a grapheme cluster of its own beside any other such unit, as the
 * editor's segmenter splits text: no mark, joiner, surrogate, CR or jamo, which join their
 * neighbours. A text of such units has one cluster per unit.
 */
export function isLoneCluster(code: number): boolean {
  if (code >= 0xd8_00 && code <= 0xdf_ff) return false;
  if (alone[code] === 0) {
    const unit = String.fromCharCode(code);
    // NUL forces a grapheme boundary on either side, so the five pairs can share one
    // segmentation. A mark can join a letter, CR a line feed, and a jamo a Hangul syllable.
    const sample = `a${unit}\0가${unit}\0${unit}a\0${unit}\n\0${unit}가`;
    const segments = graphemeSegmenter().segment(sample);
    let lone = true;
    for (let boundary = 1; lone && boundary < sample.length; boundary += 3)
      lone = segments.containing(boundary)?.index === boundary;
    alone[code] = lone ? 1 : 2;
  }
  return alone[code] === 1;
}

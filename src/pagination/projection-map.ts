// Positions between the paged projection and the canonical whole document, kept exact as both
// change between layouts. A layout builds the map from the page transform (`mapPosition`); each
// edit made on one document and mirrored onto the other then extends it: the projection step
// inverted and the canonical step, paired as mirrors, so positions inside newly inserted content
// map across too.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Mapping, type Step, type StepMap } from 'prosemirror-transform';
import { FRAGMENT_RULES, type FragmentRules, joinDocumentPages } from '../model/index.js';
import { type MapDirection, mapPosition, textSide } from './page-positions.js';
import { mapStepRange, mirrorStep } from './projection-steps.js';

/** The positions between a paged projection and the canonical whole document it shows. */
export interface ProjectionMap {
  /** The map goes through a temporary suggestion decision as well as the page transform. */
  readonly isReading: boolean;
  readonly projection: ProseMirrorNode;
  readonly canonical: ProseMirrorNode;
  /**
   * How many step maps it runs through; it grows with each mirrored edit that moves positions until
   * the next layout.
   */
  readonly length: number;
  /** A projection position in the canonical document, as `PageMap.toCanonical`. */
  toCanonical: (pos: number, assoc?: -1 | 1) => number | null;
  /** A canonical position in the projection, as `PageMap.toProjection`. */
  toProjection(pos: number, assoc?: -1 | 1): number | null;
  /** The mapping from canonical positions to projection positions, as a decoration set maps by. */
  toProjectionMapping(): Mapping;
  /** A step on one document as the same edit on the other; null when it cannot be placed. */
  mapStep(step: Step, direction: MapDirection): Step | null;
  /** The map after the same edit made on both documents: `projection` and `canonical` after it. */
  advance(edit: MirroredEdit): ProjectionMap;
  /** The map after an edit made on the canonical document alone. */
  advanceCanonical(step: Step, canonical: ProseMirrorNode): ProjectionMap;
  /** The map after an edit made on the projection alone, such as a repeated header row's copy. */
  advanceProjection(step: Step, projection: ProseMirrorNode): ProjectionMap;
  /**
   * A step the canonical document took, giving `canonical`, mirrored onto the projection; null
   * when it cannot be placed.
   */
  mirror(step: Step, canonical: ProseMirrorNode): Mirrored | null;
  /**
   * The same map on another instance of its projection document, equal to it, as a transaction
   * that took the same steps holds it.
   */
  on(projection: ProseMirrorNode): ProjectionMap;
}

/** The same edit made on both documents, and both documents after it. */
interface MirroredEdit {
  readonly projectionStep: Step;
  readonly projection: ProseMirrorNode;
  readonly canonicalStep: Step;
  readonly canonical: ProseMirrorNode;
}

/** A canonical step mirrored onto the projection: the steps it took there, and after them. */
export interface Mirrored {
  readonly steps: readonly Step[];
  readonly projection: ProseMirrorNode;
  readonly map: ProjectionMap;
}

// A mirror recovers offsets inside the new ranges. A browser step can remove page wrappers
// along with the old text while its canonical step inserts the same content.
// A position, or null when it is outside the document: a position inside content one document holds
// and the other does not, such as a footnote entry no marker cites (DOCE-FOOTNOTES-1.9), which the
// pages leave out, maps to no place of the other.
const inside = (doc: ProseMirrorNode, pos: number | null) =>
  pos === null || pos < 0 || pos > doc.content.size ? null : pos;
const sizes = (map: StepMap) => {
  const all: number[] = [];
  map.forEach((...ends) => all.push(ends[3] - ends[2]));
  return all.join(',');
};

function sameInsertions(left: StepMap, right: StepMap): boolean {
  return sizes(left) === sizes(right);
}

// Whether a step map moves no position, as a mark's or an attribute's does.
function movesNothing(map: StepMap | undefined): boolean {
  let moves = false;
  map?.forEach(() => {
    moves = true;
  });
  return !moves;
}

// The inverse of a mapping, worked out once and shared by every map that runs through the same one.
interface Inverse {
  backward: Mapping | null;
}

function mapFrom(
  docs: {
    readonly projection: ProseMirrorNode;
    readonly canonical: ProseMirrorNode;
    readonly isReading?: boolean;
  },
  forward: Mapping,
  inverse: Inverse = { backward: null },
): ProjectionMap {
  const { projection, canonical, isReading = false } = docs;
  const positions = () => {
    inverse.backward ??= forward.invert();
    return { projection, canonical, forward, backward: inverse.backward };
  };
  // An edit that moves no position, such as a mark over the whole document, keeps the mapping, so
  // each of its many steps does not copy and invert a mapping that grows by one each time.
  const extended = (
    maps: { readonly before?: StepMap; readonly after?: StepMap; readonly mirror?: boolean },
    docs: { readonly projection: ProseMirrorNode; readonly canonical: ProseMirrorNode },
  ) => {
    if (movesNothing(maps.before) && movesNothing(maps.after))
      return mapFrom({ ...docs, isReading }, forward, inverse);
    const next = new Mapping();
    if (maps.before) next.appendMap(maps.before);
    next.appendMapping(forward);
    // Paired as mirrors, the canonical map's insertions map back onto the projection's.
    if (maps.after) next.appendMap(maps.after, maps.mirror ? 0 : undefined);
    return mapFrom({ ...docs, isReading }, next);
  };
  const map: ProjectionMap = {
    isReading,
    projection,
    canonical,
    length: forward.maps.length,
    toCanonical: (pos, assoc) =>
      inside(
        canonical,
        inside(projection, pos) === null
          ? null
          : mapPosition(
              positions(),
              { pos, assoc: assoc ?? textSide(projection, pos) },
              'toCanonical',
            ),
      ),
    toProjection: (pos, assoc = 1) =>
      inside(projection, mapPosition(positions(), { pos, assoc }, 'toProjection')),
    toProjectionMapping: () => positions().backward,
    mapStep: (step, direction) =>
      mapStepRange(step, {
        direction,
        map: (pos, assoc) => mapPosition(positions(), { pos, assoc }, direction),
        side: (pos) => textSide(projection, pos),
        through: direction === 'toCanonical' ? forward : positions().backward,
      }),
    advance: (edit) => {
      const before = edit.projectionStep.getMap();
      const after = edit.canonicalStep.getMap();
      return extended(
        { before: before.invert(), after, mirror: sameInsertions(before, after) },
        { projection: edit.projection, canonical: edit.canonical },
      );
    },
    advanceCanonical: (step, next) =>
      extended({ after: step.getMap() }, { projection, canonical: next }),
    advanceProjection: (step, next) =>
      extended({ before: step.getMap().invert() }, { projection: next, canonical }),
    mirror: (step, next) => mirrorStep(map, { step, canonical: next }),
    on: (next) =>
      next === projection
        ? map
        : mapFrom({ projection: next, canonical, isReading }, forward, inverse),
  };
  return map;
}

/**
 * The map of a paged projection, built from the page transform that joins its pages by `rules`;
 * its `canonical` is the whole document they join into.
 */
export function createProjectionMap(
  projection: ProseMirrorNode,
  rules: FragmentRules = FRAGMENT_RULES,
  reading?: { readonly original: ProseMirrorNode; readonly mapping: Mapping },
): ProjectionMap {
  const joined = joinDocumentPages(projection, rules);
  // Join the pages into the reading first. The inverse of the view-only decision then
  // restores the positions of hidden text, removed blocks and paragraph boundaries.
  if (reading) joined.mapping.appendMappingInverted(reading.mapping);
  return mapFrom(
    { projection, canonical: reading?.original ?? joined.doc, isReading: !!reading },
    joined.mapping,
  );
}

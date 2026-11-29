// The lines of the text blocks inside a top-level container of a page, such as a table's cells'
// paragraphs: the engine lays the container out as it measures it, and writes down the line table
// of each text block its geometry lays out on the way (DOCE-PAGINATION-11.2).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { BlockGeometry, BlockPlace } from '../layout-engine/blocks/types.js';
import { blockInsertedKey, type holdInsertedTexts, NO_INSERTED } from './inserted-texts.js';
import { partId } from './part-ids.js';
import type { DrawnLines, NestedLinesPlace } from './text-engine-types.js';

/**
 * Where block geometry's text blocks are written down while a container is laid out for the lines
 * its text blocks are drawn on; null at any other time.
 */
export interface LinesRecorder {
  lines: Map<ProseMirrorNode, DrawnLines> | null;
  /** The labels the container's captions show while it is laid out; the numbers' by default. */
  labelOf?: ((caption: ProseMirrorNode) => string | undefined) | null | undefined;
  /** The parts that continue the container's split text blocks, by part, while it is laid out. */
  next?: ReadonlyMap<ProseMirrorNode, ProseMirrorNode> | null | undefined;
}

interface NestedSource {
  readonly geometry: { layoutBlock(node: ProseMirrorNode, place: BlockPlace): BlockGeometry };
  readonly recorder: LinesRecorder;
  readonly words: ReturnType<typeof holdInsertedTexts>;
  readonly widthOf: (scope: string | null) => number;
  /** A footnote marker's or entry's number, which its width follows. */
  readonly footnoteOf: (part: ProseMirrorNode) => string | undefined;
  /** What the container's layout depends on in the current markup. */
  readonly markupKey: (node: ProseMirrorNode) => string;
  /** A caption's label in the measured document, whose width the caption's lines follow. */
  readonly labelOf?: ((caption: ProseMirrorNode) => string | undefined) | undefined;
  /** What the template variables anywhere in a node show, as a key (`bodyVariablesKey`). */
  readonly variablesKey?: ((node: ProseMirrorNode) => string) | undefined;
}

/**
 * The numbers of the footnote markers and entries anywhere in a node, in order, as a key: a
 * marker's or an entry's width follows its number.
 */
export function footnoteNumbersKey(
  node: ProseMirrorNode,
  footnoteOf: NestedSource['footnoteOf'],
): string {
  let key = '';
  node.descendants((child) => {
    const name = child.type.name;
    if (name === 'footnote_reference' || name === 'footnote_entry')
      key += `,${footnoteOf(child) ?? ''}`;
  });
  return key;
}

// The labels a container's captions show, in order, as a key.
function labelsKey(
  container: ProseMirrorNode,
  labelOf: (caption: ProseMirrorNode) => string | undefined,
): string {
  let key = '';
  container.descendants((child) => {
    const label = labelOf(child);
    if (label !== undefined) key += `,${label}`;
    return !child.isTextblock;
  });
  return key;
}

/**
 * The nested lines of containers, kept by node, scope, numbers, markup and inserted words.
 */
export function createNestedLines(source: NestedSource) {
  let kept = new WeakMap<
    ProseMirrorNode,
    { key: string; lines: ReadonlyMap<ProseMirrorNode, DrawnLines> }
  >();
  return {
    lines(
      container: ProseMirrorNode,
      scope: string | null,
      { labelOf, inserted = NO_INSERTED, next }: NestedLinesPlace = {},
    ): ReadonlyMap<ProseMirrorNode, DrawnLines> {
      const labels = labelOf ?? source.labelOf;
      const shown = labels ? labelsKey(container, labels) : '';
      const insertedKey = blockInsertedKey(container, inserted);
      const parts = next ? [...next.values()].map((part) => String(partId(part))).join(',') : '';
      const key = `${scope ?? ''}|${footnoteNumbersKey(container, source.footnoteOf)}|${source.markupKey(container)}${source.variablesKey?.(container) ?? ''}|${shown}|${insertedKey}|${parts}`;
      const found = kept.get(container);
      if (found?.key === key) return found.lines;
      const { geometry, recorder, words } = source;
      const recorded = new Map<ProseMirrorNode, DrawnLines>();
      recorder.lines = recorded;
      recorder.labelOf = labelOf ?? null;
      recorder.next = next ?? null;
      try {
        const result = words.with(inserted, () =>
          geometry.layoutBlock(container, { width: source.widthOf(scope), scope }),
        );
        const lines: ReadonlyMap<ProseMirrorNode, DrawnLines> = result.ok ? recorded : new Map();
        kept.set(container, { key, lines });
        return lines;
      } finally {
        recorder.labelOf = null;
        recorder.next = null;
        recorder.lines = null;
      }
    },
    forget() {
      kept = new WeakMap();
    },
  };
}

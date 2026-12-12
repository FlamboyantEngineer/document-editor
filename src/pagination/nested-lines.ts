// The lines of the text blocks inside a top-level container of a page, such as a table's cells'
// paragraphs: the engine lays the container out as it measures it, and writes down the line table
// of each text block its geometry lays out on the way (DOCE-PAGINATION-11.2).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { BlockGeometry, BlockPlace } from '../layout-engine/blocks/types.js';
import { blockInsertedKey, type holdInsertedTexts, NO_INSERTED } from './inserted-texts.js';
import type { LineRecording } from './numbered-text.js';
import { partId } from './part-ids.js';
import type { DrawnLines, NestedLinesPlace } from './text-engine-types.js';

interface NestedSource {
  readonly geometry: { layoutBlock(node: ProseMirrorNode, place: BlockPlace): BlockGeometry };
  readonly recording: LineRecording;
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
  /** How many provisional atoms the engine has sized. */
  readonly provisional: () => number;
  /** Lays out a container under its key, keeping the parts it holds (DOCE-PAGINATION-11.17). */
  readonly measuring: <T>(key: string, lay: () => T) => T;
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
      const before = source.provisional();
      const lay = () =>
        source.geometry.layoutBlock(container, { width: source.widthOf(scope), scope });
      // With no inserted words, the rows, cells and items not typed in draw the lines they drew.
      const { laid, lines: recorded } = source.recording.record(
        () => source.words.with(inserted, () => (insertedKey ? lay() : source.measuring(key, lay))),
        { labelOf, next },
      );
      const lines: ReadonlyMap<ProseMirrorNode, DrawnLines> = laid.ok ? recorded : new Map();
      if (source.provisional() === before) kept.set(container, { key, lines });
      return lines;
    },
    forget() {
      kept = new WeakMap();
    },
  };
}

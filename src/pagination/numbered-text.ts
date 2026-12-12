// The text layout the engine's block geometry reads (DOCE-PAGINATION-11.2): a heading's number
// before its first line, a numbered paragraph's number, the words other plugins insert, and, while
// a container or region is laid out for its drawn lines, each text block's line table written down.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { BlockTextLayout } from '../layout-engine/blocks/types.js';
import type { ParagraphNumber } from '../layout-engine/numbers.js';
import type { createTextLayout, TextBlockPlace } from '../layout-engine/text-layout.js';
import type { Writable } from '../utils/writable.js';
import type { InsertedTexts } from './inserted-texts.js';
import type { DrawnLines } from './text-engine-types.js';

/** The numbers the text is laid out with, by node. */
interface TextNumbers {
  readonly prefixOf: (heading: ProseMirrorNode) => string | undefined;
  readonly paragraphOf: (paragraph: ProseMirrorNode) => ParagraphNumber | undefined;
}

/** What the text blocks of a recorded layout are laid out with, beside the document's numbers. */
interface RecordedPlace {
  /** The labels the container's captions show while it is laid out; the numbers' by default. */
  readonly labelOf?: ((caption: ProseMirrorNode) => string | undefined) | undefined;
  /** The parts that continue the container's split text blocks, by part. */
  readonly next?: ReadonlyMap<ProseMirrorNode, ProseMirrorNode> | undefined;
}

/** The lines of each text block laid out while a layout is recorded. */
type RecordedLines = Map<ProseMirrorNode, DrawnLines>;

/** What a layout laid out, and the lines written down while it ran. */
interface RecordedLayout<Laid> {
  laid: Laid;
  lines: RecordedLines;
}

/** Writes down the line table of each text block laid out while a layout runs. */
export function createLineRecording() {
  let into: RecordedLines | null = null;
  let place: RecordedPlace = {};
  return {
    /** What `lay` laid out, and the lines of the text blocks laid out while it ran. */
    record<Laid>(lay: () => Laid, at: RecordedPlace = {}): RecordedLayout<Laid> {
      const outer = { into, place };
      const lines: RecordedLines = new Map();
      [into, place] = [lines, at];
      try {
        return { laid: lay(), lines };
      } finally {
        ({ into, place } = outer);
      }
    },
    /**
     * What `lay` laid out and the lines it wrote, written into the layout recorded now too: a kept
     * part's lines, noted again when the part is kept (DOCE-PAGINATION-11.17).
     */
    capture<Laid>(lay: () => Laid): RecordedLayout<Laid> {
      const outer = into;
      const lines: RecordedLines = new Map();
      into = lines;
      try {
        return { laid: lay(), lines };
      } finally {
        into = outer;
        for (const [node, drawn] of lines) outer?.set(node, drawn);
      }
    },
    /** Writes lines laid out before into the layout recorded now, as a kept footnote entry's. */
    note(lines: ReadonlyMap<ProseMirrorNode, DrawnLines>) {
      for (const [node, drawn] of lines) into?.set(node, drawn);
    },
    recording: () => into,
    labelOf: () => place.labelOf,
    nextOf: (node: ProseMirrorNode) => place.next?.get(node),
  };
}

/** The lines a layout records, and how its text blocks are laid out while it does. */
export type LineRecording = ReturnType<typeof createLineRecording>;

// The text layout block geometry reads, with each heading's number before its first line. A
// paragraph's line table is kept whole in its measurement, so it splits at a computed line start.
export function numberedText(
  text: ReturnType<typeof createTextLayout>,
  {
    numbers,
    inserted,
    recording,
  }: { numbers: () => TextNumbers; inserted: () => InsertedTexts; recording: LineRecording },
): BlockTextLayout {
  return {
    typography: (node, scope) => text.typography(node, scope),
    layoutContentsRow: (row, place) => text.layoutContentsRow(row, place),
    contentsTextWidth: (value, level) => text.contentsTextWidth(value, level),
    textWidth: (value, node, scope) => text.textWidth(value, node, scope),
    layoutContentsText: (value, place) => text.layoutContentsText(value, place),
    layoutText: (node, place) => {
      const { prefixOf, paragraphOf } = numbers();
      const prefix = place.prefix ?? prefixOf(node);
      const number = paragraphOf(node);
      const words = inserted().byBlock.get(node);
      // While a container is laid out for its drawn lines, a part a later part continues is laid
      // out with it (DOCE-PAGINATION-3.7).
      const next = recording.nextOf(node);
      const numbered: Writable<TextBlockPlace> = { ...place };
      if (prefix) numbered.prefix = prefix;
      numbered.number = number;
      if (words) numbered.inserted = words;
      if (next) numbered.next = next;
      const result = text.layoutText(node, numbered);
      const into = recording.recording();
      if (result.ok && into) {
        const justify = (place.align ?? text.typography(node, place.scope).align) === 'justify';
        into.set(node, { ...result.table, justify });
      }
      return result;
    },
  };
}

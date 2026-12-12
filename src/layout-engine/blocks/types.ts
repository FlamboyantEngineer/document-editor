// What block geometry reads and returns. The text layout it reads is the engine's (thread G's
// `TextLayout`); only the part block geometry uses is named here, so either side can grow.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { ChildLayout, LayoutBlock } from '../../model/index.js';
import type { AtomCache } from '../atoms.js';
import type { ContentsRow, ContentsRowPlace, ContentsRowTable } from '../contents-row.js';
import type { LineTable } from '../line-table.js';
import type { MathRecorder } from '../math-atoms.js';
import type { RuleSizes } from '../rule-sizes.js';
import type { VariableTexts } from '../runs.js';
import type { TextBlockLayout, TextBlockPlace } from '../text-layout.js';
import type { BlockTypography, TextAlign } from '../typography.js';
import type { BlockMetrics, PageRegionMetrics } from './metrics.js';

/**
 * The part of the text layout engine (`TextLayout`) block geometry reads: a text block's margins
 * and its line table. The engine is one; a test may stand in for it.
 */
export interface BlockTextLayout {
  typography(
    node: ProseMirrorNode,
    scope?: string | null,
  ): Pick<BlockTypography, 'marginTop' | 'marginBottom'>;
  layoutText(node: ProseMirrorNode, place: TextBlockPlace): TextBlockLayout;
  /** A list of contents row's lines and boxes. */
  layoutContentsRow(row: ContentsRow, place: ContentsRowPlace): ContentsRowLayout;
  /** A text's width in a block's font, such as a display equation's automatic number. */
  textWidth(text: string, node: ProseMirrorNode, scope?: string | null): number;
  /** A text's width in a list of contents level's font, as its row sizes it. */
  contentsTextWidth: (text: string, level: ContentsTextLevel) => number;
  /** A list of contents' title or empty message on lines. */
  layoutContentsText(text: string, place: ContentsTextPlace): ContentsTextLayout;
}

/** A list of contents row laid out, or why it cannot be. */
type ContentsRowLayout =
  ({ readonly ok: true } & ContentsRowTable) | { readonly ok: false; readonly reason: string };

/** Which list of contents level's font a text is in. */
interface ContentsTextLevel {
  readonly kind: string;
  readonly level: number;
  readonly scope?: string | null | undefined;
}

/** Where a list of contents' title or empty message is laid out. */
interface ContentsTextPlace {
  readonly width: number;
  readonly kind: string;
  readonly scope?: string | null | undefined;
  readonly role: 'title' | 'empty';
}

/** A list of contents' title or empty message on lines, or why it cannot be. */
type ContentsTextLayout =
  | { readonly ok: true; readonly table: LineTable }
  | { readonly ok: false; readonly reason: string };

/** One row a list of contents shows. */
export interface ContentsListEntry {
  /** Its level, 1 to 6; a group heading's 0 is drawn as level 1. */
  readonly level: number;
  readonly number: string;
  readonly text: string;
  /** Whether it is a group's heading, drawn bold and without a page. */
  readonly heading?: boolean | undefined;
}

/** What a list of contents block shows, as its node view draws it. */
export interface ContentsList {
  /** Its kind (`toc`, `figures` or a host's), whose template settings it takes. */
  readonly kind: string;
  /** Its title, or null when it shows none, as a split list's later parts. */
  readonly title: string | null;
  /** What it shows when it lists nothing, under its title; null when it lists something. */
  readonly empty: string | null;
  /** The rows it shows, in order. */
  readonly entries: readonly ContentsListEntry[];
  /** The text between an entry's number and its text. */
  readonly separator: string;
  readonly showPage: boolean;
  /** Whether each level, from level 1, draws a leader before its page. */
  readonly leaders: readonly boolean[];
}

/** How the pages draw a list of contents block. */
export interface ContentsDrawn {
  /** Each level's page box width in CSS pixels, from level 1; null where rows show no page. */
  readonly pageWidths: readonly (number | null)[];
  /** Where each row's text starts each of its lines, by offset in its text. */
  readonly rows: readonly (readonly number[] | undefined)[];
  /** Where the title, and the message shown when the list lists nothing, start each line. */
  readonly title?: readonly number[] | undefined;
  readonly empty?: readonly number[] | undefined;
}

/** Which part of a page a block is laid out in; a header's and a footer's blocks take no margins. */
type BlockRegion = 'content' | 'header' | 'footer';

/** Where a block is laid out. */
export interface BlockPlace {
  /** The content width it gets. */
  readonly width: number;
  /** The template section it is in; null or none for the template's own scope. */
  readonly scope?: string | null | undefined;
  /** A stored document section's region geometry over the template scope's. */
  readonly regionMetrics?: PageRegionMetrics | undefined;
  readonly region?: BlockRegion | undefined;
  /** The text its template variables show, for a header or footer drawn with known values. */
  readonly variables?: VariableTexts | undefined;
  /** The alignment its object gives a caption in place of the caption's own. */
  readonly align?: TextAlign | undefined;
  /**
   * The alignment the table cell holding it gives a paragraph or heading in place of its own, at
   * any depth in the cell; none in a cell left at the default (DOCE-PAGINATION-10.5).
   */
  readonly cellAlign?: TextAlign | undefined;
}

/** A block laid out without the DOM, in the shape the page layout reads. */
export type BlockGeometry =
  | {
      readonly ok: true;
      readonly block: LayoutBlock;
    }
  | {
      readonly ok: false;
      /** The node the engine cannot lay out yet, and why. */
      readonly node: ProseMirrorNode;
      readonly reason: string;
    };

/** A page header, footer or footnote area laid out without the DOM. */
export type RegionGeometry =
  | {
      readonly ok: true;
      /** Its height; 0 for an empty region, which the page does not draw. */
      readonly height: number;
      /** The space between it and the page's content. */
      readonly gap: number;
      /** Where each block or entry sits, from the first one's top. */
      readonly children: readonly ChildLayout[];
      /** A header or footer whose content is taller than its height, which cuts the rest off. */
      readonly clipped?: boolean | undefined;
    }
  | { readonly ok: false; readonly node: ProseMirrorNode; readonly reason: string };

/** What block geometry is computed from. */
export interface BlockLayoutOptions {
  readonly text: BlockTextLayout;
  readonly atoms: AtomCache;
  /** The template's numbers in a scope (`blockMetrics`). */
  readonly metrics: (scope: string | null) => BlockMetrics;
  /** The label a caption's line starts with, such as `Table 1.2 - `; none by default. */
  readonly labelOf?: ((caption: ProseMirrorNode) => string | undefined) | undefined;
  /** A footnote entry's number (`numbersByNode`); an entry without one is laid out without it. */
  readonly footnoteOf?: ((entry: ProseMirrorNode) => string | undefined) | undefined;
  /** What a list of contents block shows; one without its rows takes no room. */
  readonly contentsOf: (node: ProseMirrorNode) => ContentsList | undefined;
  /**
   * How many digits a list of contents keeps room for in each page number (DOCE-PAGINATION-10.11):
   * every row's page box is this many of its font's `0`, whatever its page reads.
   */
  readonly pageDigits: () => number;
  /**
   * A display equation's automatic number, such as `(3)`, drawn at its line's end; the equation
   * is fitted into its line less the number's width (DOCE-PAGINATION-12.10).
   */
  readonly equationOf?: ((equation: ProseMirrorNode) => string | undefined) | undefined;
  /** Told each display equation laid out from its layout, with its box and scale. */
  readonly onMath?: MathRecorder | undefined;
  /** Told each figure's image box and each table's columns and rows as they are laid out. */
  readonly onObject?: ((node: ProseMirrorNode, box: ObjectBox) => void) | undefined;
  /** The nodes the host's layout rules size (DOCE-PAGINATION-14.1), over the engine's own layout. */
  readonly ruleSizes?: RuleSizes | undefined;
  /**
   * Told of each block inside another that cannot be laid out, with why; the block then takes no
   * room and the one holding it is laid out. Without it, the one holding it cannot be laid out
   * either.
   */
  readonly onRefused?: ((node: ProseMirrorNode, reason: string) => void) | undefined;
  /** Where the cells and items that hold only text are kept; laid out each time without it. */
  readonly kept?: KeptParts | undefined;
}

/**
 * Where the engine laid out an object a writer resizes, in CSS pixels at scale 1: a figure's image
 * box, or a table's column widths and row heights, with the width of the place it was laid out in
 * (DOCE-PAGINATION-10.12). Resizing reads these, never the drawn element.
 */
export type ObjectBox =
  | {
      readonly kind: 'figure';
      readonly width: number;
      readonly height: number;
      /** The content width of the place the figure is in. */
      readonly room: number;
    }
  | {
      readonly kind: 'table';
      /** Each column's width, a cell spanning columns taking theirs. */
      readonly columns: readonly number[];
      /** Each row's height, its cells' padding and the halves of their borders included. */
      readonly rows: readonly number[];
      /** A cell's padding and half its border, above and below its content. */
      readonly edge: number;
      /** The content width of the place the table is in. */
      readonly room: number;
    };

/** A table cell's height, or why it cannot be laid out. */
export type CellGeometry = { readonly height: number } | BlockGeometry;

/**
 * Keeps the layouts of the table cells and list items that hold only text, by node, while the
 * engine lays out the block holding them under the same key (DOCE-PAGINATION-11.17): typing in one
 * cell of a long table lays that cell out, and takes every other cell's height as it was.
 */
export interface KeptParts {
  /** A cell's height laid out at `key`, by `lay` unless it is kept. */
  readonly cell: (cell: ProseMirrorNode, key: string, lay: () => CellGeometry) => CellGeometry;
  /** A row's height, its tallest cell's, laid out at `key`, by `lay` unless it is kept. */
  readonly row: (row: ProseMirrorNode, key: string, lay: () => CellGeometry) => CellGeometry;
  /** A list item laid out at `key`, by `lay` unless it is kept. */
  readonly item: (item: ProseMirrorNode, key: string, lay: () => BlockGeometry) => BlockGeometry;
}

/** Block geometry. */
export interface BlockLayout {
  /** A block's height, margins and the measurement its split reads. */
  layoutBlock(node: ProseMirrorNode, place: BlockPlace): BlockGeometry;
  /**
   * A page header's, footer's or footnote area's height, gap and children; a footnote area's
   * entries each through `entry` when given, which may give back one laid out before.
   */
  layoutRegion(
    node: ProseMirrorNode,
    place: Omit<BlockPlace, 'region'>,
    entry?: EntryLayout,
  ): RegionGeometry;
}

/** Lays a footnote area's entry out (`lay`), or gives back what laying it out gave before. */
export type EntryLayout = (entry: ProseMirrorNode, lay: () => BlockGeometry) => BlockGeometry;

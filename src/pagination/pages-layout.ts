// The pages' layout as data (DOCE-PAGINATION-13.2): the pages' document, each forced block's lines
// as the marks that draw them, and each variable's value as the pages show it. A viewer or a print
// draws the same pages from it without measuring anything, so every output shows the layout's
// lines and page breaks.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { isLoadingFaces } from '../document/font-registry.js';
import type {
  PagesLayout,
  PagesLayoutBlock,
  PagesLayoutMath,
  PagesLayoutNumber,
  PagesLayoutObject,
  PagesLayoutParagraphNumber,
  PagesLayoutVariable,
} from '../document/pages-layout.js';
import { isMath, type TypesetMath } from '../engine/math-typeset.js';
import { typesetMathOf } from '../engine/math-views.js';
import type { SuggestionMarkup } from '../layout-engine/hidden-suggestions.js';
import {
  drawnBlock,
  firstLineIndent,
  type LabelPart,
  labelParts,
  lineMarks,
} from '../layout-engine/line-marks.js';
import { type ResolvedFootnoteSettings, resolveFootnoteSettings } from '../model/index.js';
import { paragraphNumberingIndentationStyle } from '../model/numbering/paragraph-numbering.js';
import { continuedDirections, drawnDirection } from './block-directions.js';
import { engineNumbersKey } from './engine-numbers.js';
import { continuingParts, forcedBlocksOf } from './forced-blocks.js';
import { forcedLinesKey, sectionScope } from './forced-lines.js';
import { FORCED_REGIONS, regionBlocksOf } from './forced-regions.js';
import { NO_INSERTED } from './inserted-texts.js';
import { type LayoutInputs, layoutInputsKey } from './layout-inputs.js';
import type { LayoutState } from './layout-readiness.js';
import { pageVariablesKey } from './page-variables.js';
import type { PagesTextEngine } from './text-engine-types.js';

/** What the pages were laid out with, beside their state. */
interface PagesLayoutOptions {
  /** How the pages number their footnotes. */
  readonly footnoteNumbering?: ResolvedFootnoteSettings['numbering'] | undefined;
  /** Whether the pages are settled, with no font loading; the layout is provisional if not. */
  readonly settled?: boolean | undefined;
  /** How the pages were laid out showing suggestions; all their markup when absent. */
  readonly markup?: SuggestionMarkup | undefined;
  /**
   * What a math node was typeset as, by the math views the pages draw with, which run on the
   * canonical state; by default the pages' own state's.
   */
  readonly typesetOf?: ((node: ProseMirrorNode) => TypesetMath | null) | undefined;
}

// A caption's label in its parts, where its lines break inside or after it.
function shownLabel(table: Parameters<typeof labelParts>[0]): { label?: LabelPart[] } {
  const label = labelParts(table);
  return label ? { label } : {};
}

// Each forced block of the pages, with the marks that draw its lines, whether the view draws them
// now or not: every page of the layout is drawn on its lines.
function forcedBlocks(
  state: EditorState,
  engine: PagesTextEngine,
  { headings, paragraphs, labelOf }: ReturnType<PagesTextEngine['numbering']>,
): PagesLayoutBlock[] {
  const blocks: PagesLayoutBlock[] = [];
  const directions = continuedDirections(state.doc);
  const continuing = continuingParts(state.doc);
  let scope: string | null = null;
  state.doc.descendants((node, pos, parent) => {
    const name = node.type.name;
    if (name === 'page_section') scope = sectionScope(node);
    const region = FORCED_REGIONS.has(name);
    if (!region && parent?.type.name !== 'page_content') return !node.isTextblock;
    const place = {
      pos,
      scope,
      headings,
      numbered: paragraphs,
      inserted: NO_INSERTED,
      labelOf,
      continuing,
    };
    const forced = region
      ? regionBlocksOf(engine, node, { pos, scope, shown: pageVariablesKey.getState(state) })
      : forcedBlocksOf(engine, node, place);
    for (const { node: block, pos: at, table, prefix, prefixed } of forced) {
      if (!table) continue;
      const indent = prefixed ? firstLineIndent(table) : null;
      const rtl = drawnDirection(directions, { node: block, pos: at }) === 'rtl';
      blocks.push({
        pos: at,
        lines: table.lines.length,
        ...(prefix ? { number: prefix } : {}),
        ...(indent ? { style: indent } : {}),
        ...(rtl ? { direction: 'rtl' as const } : {}),
        marks: lineMarks(drawnBlock(block, table), table, { prefixed: Boolean(prefixed) }),
        ...(table.text === undefined ? {} : { text: table.text }),
        ...shownLabel(table),
        // Code laid out beside a gutter of line numbers is drawn with it.
        ...((table.inset ?? 0) > 0 ? { gutter: true as const } : {}),
      });
    }
    return false;
  });
  return blocks;
}

// Each variable's value as the pages draw it, from the words they draw it in, in order.
function drawnVariables(state: EditorState): PagesLayoutVariable[] {
  const set = pageVariablesKey.getState(state);
  if (!set) return [];
  const words = new Map<number, { side: number; text: string }[]>();
  for (const decoration of set.find()) {
    const { text, side } = decoration.spec as { text?: unknown; side?: unknown };
    if (typeof text !== 'string') continue;
    const own = words.get(decoration.from) ?? [];
    own.push({ side: typeof side === 'number' ? side : 0, text });
    words.set(decoration.from, own);
  }
  return [...words].map(([pos, own]) => ({
    pos,
    text: own
      .sort((a, b) => a.side - b.side)
      .map((word) => word.text)
      .join(''),
  }));
}

// Each number the pages draw from the engine, as its decorations say it.
function drawnNumbers(state: EditorState): PagesLayoutNumber[] {
  const set = engineNumbersKey.getState(state);
  if (!set) return [];
  return set.find().flatMap((decoration) => {
    const { number, heading } = decoration.spec as { number?: unknown; heading?: unknown };
    return typeof number === 'string'
      ? [{ pos: decoration.from, number, heading: heading === true }]
      : [];
  });
}

function drawnParagraphNumbers(
  paragraphs: ReturnType<PagesTextEngine['numbering']>['paragraphs'],
): PagesLayoutParagraphNumber[] {
  return [...paragraphs].map(([pos, { label, level, levelStyle, continued }]) => ({
    pos,
    text: label,
    level,
    style: paragraphNumberingIndentationStyle(levelStyle, { level, label }),
    ...(continued ? { continued: true as const } : {}),
  }));
}

// Each math node's typeset MathML, or what it shows when invalid, and where the engine placed its
// layout (DOCE-PAGINATION-12.11), read from the engine as it laid these pages out.
function drawnMath(
  state: EditorState,
  {
    typesetOf,
    engine,
  }: { typesetOf: (node: ProseMirrorNode) => TypesetMath | null; engine: PagesTextEngine },
): PagesLayoutMath[] {
  const math: PagesLayoutMath[] = [];
  state.doc.descendants((node, pos) => {
    if (!isMath(node)) return !node.isText;
    const typeset = typesetOf(node);
    const drawing = engine.mathOf(node);
    if (typeset) math.push({ ...typeset, pos, ...(drawing ? { drawing } : {}) });
    return false;
  });
  return math;
}

const objectsOf = (objects: PagesLayoutObject[]) => (objects.length ? { objects } : {});

// The box each node a host rule sized was laid out at (DOCE-PAGINATION-14.2).
function drawnObjects(state: EditorState, engine: PagesTextEngine): PagesLayoutObject[] {
  const objects: PagesLayoutObject[] = [];
  state.doc.descendants((node, pos) => {
    if (!engine.sizedType?.(node)) return !node.isText;
    const box = engine.objectOf?.(node);
    if (box) objects.push({ pos, ...box });
    return false;
  });
  return objects;
}

/**
 * Whether pages in a layout state are settled for good: laid out, and with none of the served faces
 * they draw with loading in their document. A font the host page loads for itself, which the pages
 * neither measure nor draw with, does not hold them.
 */
export function layoutSettled(state: LayoutState, measureIn: HTMLElement): boolean {
  return state === 'settled' && !isLoadingFaces(measureIn.ownerDocument);
}

// A layout's inputs and their one key.
function withInputsKey(inputs: LayoutInputs) {
  return { inputs, inputsKey: layoutInputsKey(inputs) };
}

/**
 * The layout of a pages' state drawn on the text layout engine's lines, as data a viewer or a print
 * draws without measuring; null when the pages are not laid out with the engine.
 */
export function pagesLayout(
  state: EditorState,
  options: PagesLayoutOptions = {},
): PagesLayout | null {
  const engine = forcedLinesKey.getState(state)?.engine;
  if (!engine) return null;
  const templateNumbering = resolveFootnoteSettings(engine.template).numbering;
  const footnoteNumbering = options.footnoteNumbering ?? templateNumbering;
  const inputs = engine.inputs();
  const numbering = engine.numbering(state.doc);
  const paragraphNumbers = drawnParagraphNumbers(numbering.paragraphs);
  return {
    formatVersion: 1,
    doc: state.doc.toJSON() as Record<string, unknown>,
    footnoteNumbering,
    markup: options.markup ?? 'all',
    blocks: forcedBlocks(state, engine, numbering),
    variables: drawnVariables(state),
    numbers: drawnNumbers(state),
    ...(paragraphNumbers.length ? { paragraphNumbers } : {}),
    math: drawnMath(state, {
      typesetOf: options.typesetOf ?? ((node) => typesetMathOf(state, node)),
      engine,
    }),
    ...objectsOf(drawnObjects(state, engine)),
    fonts: engine.fonts?.() ?? null,
    language: engine.language ?? '',
    ...withInputsKey(
      footnoteNumbering === templateNumbering ? inputs : { ...inputs, footnoteNumbering },
    ),
    provisional: options.settled === false,
  };
}

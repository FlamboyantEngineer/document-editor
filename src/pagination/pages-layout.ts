// The pages' layout as data (DOCE-PAGINATION-13.2): the pages' document, each forced block's lines
// as the marks that draw them, and each variable's value as the pages show it. A viewer or a print
// draws the same pages from it without measuring anything, so every output shows the layout's
// lines and page breaks.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { type Decoration, DecorationSet } from 'prosemirror-view';
import { isLoadingFaces } from '../document/font-registry.js';
import type {
  PagesLayout,
  PagesLayoutBlock,
  PagesLayoutContents,
  PagesLayoutMath,
  PagesLayoutNumber,
  PagesLayoutObject,
  PagesLayoutParagraphNumber,
  PagesLayoutVariable,
} from '../document/pages-layout.js';
import type { PrintedContents } from '../engine/contents.js';
import { isMath, type TypesetMath } from '../engine/math-typeset.js';
import { typesetMathOf } from '../engine/math-views.js';
import type { SuggestionMarkup } from '../layout-engine/hidden-suggestions.js';
import {
  drawnBlock,
  firstLineIndent,
  labelParts,
  lineMarks,
  linesHeight,
} from '../layout-engine/line-marks.js';
import {
  getDocumentDirection,
  type ResolvedFootnoteSettings,
  resolveFootnoteSettings,
  type TemplateFile,
} from '../model/index.js';
import { formatParagraphNumberingIndent } from '../model/numbering/paragraph-numbering.js';
import { documentPages } from '../model/pagination/document-pages.js';
import { isJsonObject, isNumber, isString } from '../utils/value-guards.js';
import type { Writable } from '../utils/writable.js';
import { fittedFigures } from './block-edges.js';
import { decorationSpec } from './decoration-parts.js';
import { engineNumbersKey } from './engine-numbers.js';
import { forcedLinesKey } from './forced-lines.js';
import { pagesForcedBlocks } from './forced-regions.js';
import { NO_INSERTED } from './inserted-texts.js';
import { layoutInputsKey } from './layout-inputs.js';
import type { LayoutState } from './layout-readiness.js';
import { pageVariablesKey } from './page-variables.js';
import type { PagesTextEngine } from './text-engine-types.js';

/** What the pages were laid out with, beside their state. */
interface PagesLayoutOptions {
  /** The current template, whose metadata can change without a new page layout. */
  readonly template?: TemplateFile | undefined;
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
  /**
   * What a list of contents block draws with the decorations the pages draw it with, by the
   * contents plugin of the canonical state; lists are left out without it.
   */
  readonly contentsOf?: ContentsOf | undefined;
}

type ContentsOf = (
  node: ProseMirrorNode,
  decorations: readonly Decoration[],
) => PrintedContents | undefined;

// Each forced block of the pages, with the marks that draw its lines, whether the view draws them
// now or not: every page of the layout is drawn on its lines.
// The document as ProseMirror's JSON of it, which is always an object.
function jsonDoc(doc: ProseMirrorNode): PagesLayout['doc'] {
  const json: unknown = doc.toJSON();
  if (!isJsonObject(json)) throw new TypeError('A document is JSON.');
  return json;
}

function forcedBlocks(state: EditorState, engine: PagesTextEngine): PagesLayoutBlock[] {
  const rtl = getDocumentDirection(state.doc, engine.template) === 'rtl';
  return pagesForcedBlocks(state, engine, NO_INSERTED).flatMap((page) =>
    page.flatMap(({ block: { node, owner, pos, table, prefix, prefixed } }) => {
      if (!table) return [];
      const indent = prefixed ? firstLineIndent(table) : null;
      // Drawn at its lines' planned height, but for code, whose gutter is drawn beside its lines.
      const height = owner || node.type.spec.code === true ? null : linesHeight(table);
      const style = [indent, height].filter(Boolean).join('; ');
      const marks = lineMarks(drawnBlock(node, table), table, { prefixed: Boolean(prefixed) });
      const block: Writable<PagesLayoutBlock> = { pos, lines: table.lines.length, marks };
      if (prefix) block.number = prefix;
      if (style) block.style = style;
      if (rtl) block.direction = 'rtl';
      if (table.text !== undefined) block.text = table.text;
      // A caption's label in its parts, where its lines break inside or after it.
      const label = labelParts(table);
      if (label) block.label = label;
      // Code laid out beside a gutter of line numbers is drawn with it.
      if ((table.inset ?? 0) > 0) block.gutter = true;
      return block;
    }),
  );
}

// Each variable's value as the pages draw it, from the words they draw it in, in order.
function drawnVariables(state: EditorState): PagesLayoutVariable[] {
  const set = pageVariablesKey.getState(state);
  if (!set) return [];
  const words = new Map<number, { side: number; text: string }[]>();
  for (const decoration of set.find()) {
    const { text, side } = decorationSpec(decoration);
    if (!isString(text)) continue;
    const own = words.get(decoration.from) ?? [];
    own.push({ side: isNumber(side) ? side : 0, text });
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
    const { number, heading } = decorationSpec(decoration);
    return isString(number) ? [{ pos: decoration.from, number, heading: heading === true }] : [];
  });
}

function drawnParagraphNumbers(
  paragraphs: ReturnType<PagesTextEngine['numbering']>['paragraphs'],
): PagesLayoutParagraphNumber[] {
  return [...paragraphs].map(([pos, { label, level, levelStyle, continued }]) => {
    const style = formatParagraphNumberingIndent(levelStyle, { level, label });
    const number: Writable<PagesLayoutParagraphNumber> = { pos, text: label, level, style };
    if (continued) number.continued = true;
    return number;
  });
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
    if (typeset) {
      const drawn: Writable<PagesLayoutMath> = { ...typeset, pos };
      if (drawing) drawn.drawing = drawing;
      math.push(drawn);
    }
    return false;
  });
  return math;
}

// Each list of contents of the pages as they draw it: its rows from the node decorations the
// pages' plugins draw on it, on the lines the engine lays them out on in its section's scope, drawn
// now or not.
function drawnContents(
  state: EditorState,
  { engine, contentsOf }: { engine: PagesTextEngine; contentsOf: ContentsOf },
): PagesLayoutContents[] {
  const lists: { node: ProseMirrorNode; pos: number; scope: string | null }[] = [];
  for (const { node: page, pos: pagePos, section } of documentPages(state.doc)) {
    page.descendants((node, at) => {
      if (node.type.name === 'toc_block')
        lists.push({ node, pos: pagePos + 1 + at, scope: section.scope });
      return !node.isTextblock && node.type.name !== 'toc_block';
    });
  }
  if (lists.length === 0) return [];
  const sets = state.plugins.flatMap((plugin) => {
    const set = plugin.props.decorations?.call(plugin, state);
    return set instanceof DecorationSet ? [set] : [];
  });
  return lists.flatMap(({ node, pos, scope }) => {
    const end = pos + node.nodeSize;
    const decorations = sets.flatMap((set) =>
      set.find(pos, end).filter((each) => each.from === pos && each.to === end),
    );
    const printed = contentsOf(node, decorations);
    if (!printed) return [];
    return [{ pos, ...printed, drawn: engine.contentsDrawn(node, scope, NO_INSERTED) }];
  });
}

// The box each node a host rule sized was laid out at (DOCE-PAGINATION-14.2).
function drawnObjects(state: EditorState, engine: PagesTextEngine): PagesLayoutObject[] {
  const objects: PagesLayoutObject[] = [];
  state.doc.descendants((node, pos) => {
    if (!engine.sizedType(node)) return !node.isText;
    const box = engine.objectOf(node);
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
  const inputs = engine.inputs(options.template);
  const numbering = engine.numbering(state.doc);
  const paragraphNumbers = drawnParagraphNumbers(numbering.paragraphs);
  const blocks = forcedBlocks(state, engine);
  const variables = drawnVariables(state);
  const numbers = drawnNumbers(state);
  const math = drawnMath(state, {
    typesetOf: options.typesetOf ?? ((node) => typesetMathOf(state, node)),
    engine,
  });
  const contents = options.contentsOf
    ? drawnContents(state, { engine, contentsOf: options.contentsOf })
    : [];
  const objects = drawnObjects(state, engine);
  // The layout's inputs and their one key.
  const laidInputs =
    footnoteNumbering === templateNumbering ? inputs : { ...inputs, footnoteNumbering };
  const layout: Writable<PagesLayout> = {
    formatVersion: 1,
    doc: jsonDoc(state.doc),
    footnoteNumbering,
    markup: options.markup ?? 'all',
    blocks,
    variables,
    numbers,
    math,
    fonts: engine.fonts(),
    language: engine.language,
    inputs: laidInputs,
    inputsKey: layoutInputsKey(laidInputs),
    provisional: options.settled === false,
  };
  if (paragraphNumbers.length) layout.paragraphNumbers = paragraphNumbers;
  if (contents.length) layout.contents = contents;
  if (objects.length) layout.objects = objects;
  const figures = fittedFigures(state);
  if (figures.length) layout.fittedFigures = figures;
  if (getDocumentDirection(state.doc, engine.template) === 'rtl') layout.direction = 'rtl';
  return layout;
}

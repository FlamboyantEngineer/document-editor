// Forced lines in page headers, footers and footnote areas (DOCE-PAGINATION-11.2, 11.10): each
// text block of a drawn page's header, footer and footnote area is drawn on the lines the engine laid it out on with
// its region, with the texts its template variables show there (`createPageVariables`). The
// variables' values are the page variables' own decorations, so they are read as the view draws,
// after every plugin's state is known, and the sets are kept by node and lines as the content's are.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { DecorationSet } from 'prosemirror-view';
import { getDocumentDirection, type TextDirection } from '../model/index.js';
import { documentPages, type PagedSection } from '../model/pagination/document-pages.js';
import { continuingParts, type ForcedBlock, forcedBlocksOf, NOT_LAID } from './forced-blocks.js';
import { forcedLinesKey, type ForcedLinesState, isDrawn } from './forced-lines.js';
import { type Builder, containerSet } from './forced-sets.js';
import { type InsertedTexts, NO_INSERTED } from './inserted-texts.js';
import { getPageMetrics } from './layout-marks.js';
import { type LayoutScope, layoutScope } from './layout-scope.js';
import { makeSet, pagesSet } from './page-sets.js';
import { pageVariablesKey, shownVariableText } from './page-variables.js';
import type { PagesTextEngine } from './text-engine-types.js';

/** A page region whose text blocks are drawn on forced lines. */
export type ForcedRegion = 'header' | 'footer' | 'footnotes';

/** Finds the region drawing whose measured rows the page variables share. */
export const forcedRegionsKey = new PluginKey('forced-regions');

/** The page regions whose text blocks are drawn on forced lines, by node type. */
const FORCED_REGIONS: ReadonlyMap<string, ForcedRegion> = new Map([
  ['page_header', 'header'],
  ['page_footer', 'footer'],
  ['page_footnotes', 'footnotes'],
]);

/** The texts a region's template variables show, by key, as the view draws them. */
export function regionVariableTexts(
  region: ProseMirrorNode,
  pos: number,
  shown: DecorationSet | undefined,
): ReadonlyMap<string, string> {
  const texts = new Map<string, string>();
  region.descendants((child, offset) => {
    if (child.type.name !== 'template_variable') return true;
    // Its value is drawn inside it, word by word: past the region's start, its offset and its own start.
    const inside = pos + offset + 2;
    texts.set(String(child.attrs.variableKey ?? ''), shownVariableText(shown, inside));
    return false;
  });
  return texts;
}

/** Where a page's header or footer is, and the variable values the view draws in it. */
interface RegionPlace {
  readonly pos: number;
  readonly scope: LayoutScope;
  readonly shown: DecorationSet | undefined;
}

// Footnote entries are measured before placement, using the same variable widths as body text.
function regionLinesOf(engine: PagesTextEngine, region: ProseMirrorNode, at: RegionPlace) {
  const texts =
    region.type.name === 'page_footnotes'
      ? undefined
      : regionVariableTexts(region, at.pos, at.shown);
  return engine.regionLines(region, at.scope, texts);
}

/** The forced blocks of a page's header or footer: its text blocks, with the lines laid out. */
function regionBlocksOf(
  engine: PagesTextEngine,
  region: ProseMirrorNode,
  at: RegionPlace,
): ForcedBlock[] {
  const lines = regionLinesOf(engine, region, at);
  const blocks: ForcedBlock[] = [];
  region.descendants((node, offset) => {
    if (!node.isTextblock) return true;
    const table = lines.get(node) ?? null;
    const pos = at.pos + 1 + offset;
    blocks.push(
      table
        ? { node, pos, table, nested: true }
        : { node, pos, table, reason: NOT_LAID.reason, nested: true },
    );
    return false;
  });
  return blocks;
}

/** A forced block of a page, with the region it is in, if not the page's content. */
interface PageBlock {
  readonly block: ForcedBlock;
  readonly region?: ForcedRegion | undefined;
}

/**
 * Every page's forced blocks, page by page, its regions' in order, laid out with the words other
 * plugins insert (`inserted`) and the variable values the view draws.
 */
export function pagesForcedBlocks(
  state: EditorState,
  engine: PagesTextEngine,
  inserted: InsertedTexts,
): PageBlock[][] {
  const { headings, paragraphs, labelOf } = engine.numbering(state.doc);
  const continuing = continuingParts(state.doc);
  const drawing = { headings, paragraphs, inserted, labelOf, continuing };
  const shown = pageVariablesKey.getState(state);
  return documentPages(state.doc).map(({ node, pos: pagePos, section }) => {
    const { scope } = section;
    const regionScope = layoutScope(engine.template, section.node);
    const blocks: PageBlock[] = [];
    node.forEach((child, offset) => {
      const pos = pagePos + 1 + offset;
      const region = FORCED_REGIONS.get(child.type.name);
      if (region) {
        for (const block of regionBlocksOf(engine, child, { pos, scope: regionScope, shown }))
          blocks.push({ block, region });
      }
      if (child.type.name !== 'page_content') return;
      child.forEach((top, at) => {
        for (const block of forcedBlocksOf(engine, top, { pos: pos + 1 + at, scope, drawing }))
          blocks.push({ block });
      });
    });
    return blocks;
  });
}

interface RegionsAt {
  readonly forced: ForcedLinesState;
  readonly shown: DecorationSet | undefined;
}

// A page's set: its header's and footer's forced blocks, with their lines inside them.
function pageSet(
  builder: Builder,
  page: ProseMirrorNode,
  at: RegionsAt & { pos: number; section: PagedSection },
) {
  const children: (number | DecorationSet)[] = [];
  const { scope } = at.section;
  const regionScope = layoutScope(builder.engine.template, at.section.node);
  page.forEach((region, offset) => {
    if (!FORCED_REGIONS.has(region.type.name) || !region.childCount) return;
    const pos = at.pos + 1 + offset;
    const lines = regionLinesOf(builder.engine, region, {
      pos,
      scope: regionScope,
      shown: at.shown,
    });
    const { set } = containerSet(builder, region, { lines, scope });
    if (set !== DecorationSet.empty) children.push(offset, offset + region.nodeSize, set);
  });
  return children.length ? makeSet([], children) : DecorationSet.empty;
}

// The document's set: the regions of the pages drawn on forced lines, in their sections.
const documentSet = (builder: Builder, doc: ProseMirrorNode, at: RegionsAt) =>
  pagesSet(doc, ({ node, pos, index, section }) =>
    isDrawn(at.forced, index)
      ? pageSet(builder, node, { ...at, section, pos })
      : DecorationSet.empty,
  );

const builderFor = (
  engine: PagesTextEngine,
  { version, direction }: { version: number; direction: TextDirection },
): Builder => ({
  engine,
  version,
  direction,
  headings: new Map(),
  paragraphs: new Map(),
  continuing: Object.assign(new Map(), { hasBetween: () => false }),
  blocks: new WeakMap(),
  inserted: NO_INSERTED,
  nested: new WeakMap(),
});

/**
 * The plugin that draws page headers and footers on forced lines, on the pages the forced lines
 * draw; it goes with `forcedLines`.
 */
export function forcedRegions(): Plugin {
  let builder: Builder | null = null;
  let last:
    | (RegionsAt & {
        doc: ProseMirrorNode;
        metrics: ReturnType<typeof getPageMetrics>;
        set: DecorationSet;
      })
    | null = null;
  const decorations = (state: EditorState): DecorationSet => {
    const forced = forcedLinesKey.getState(state);
    const engine = forced?.engine;
    if (!forced || !engine) return DecorationSet.empty;
    const shown = pageVariablesKey.getState(state);
    // A layout can remeasure a footnote's variables without moving any page nodes.
    const metrics = getPageMetrics(state);
    if (
      last?.doc === state.doc &&
      last.forced === forced &&
      last.shown === shown &&
      last.metrics === metrics
    )
      return last.set;
    const direction = getDocumentDirection(state.doc, engine.template);
    if (
      builder?.engine !== engine ||
      builder.version !== forced.version ||
      builder.direction !== direction
    )
      builder = builderFor(engine, { version: forced.version, direction });
    const set = documentSet(builder, state.doc, { forced, shown });
    last = { doc: state.doc, forced, shown, metrics, set };
    return set;
  };
  return new Plugin({ key: forcedRegionsKey, props: { decorations } });
}

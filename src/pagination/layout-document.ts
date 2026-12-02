// Lays a whole document out on pages from a state that holds it: each section's blocks laid out by
// the pages' text layout engine, with no DOM, and each page left the room its header and footer
// and the footnote entries it will hold take.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { hasContents } from '../engine/contents-presence.js';
import {
  type LayoutBlock,
  layoutNextPage,
  type LayoutRules,
  resolveFootnoteSettings,
  type SectionPages,
  strandedFootnotes,
} from '../model/index.js';
import { hasBodyPageVariable } from './body-variables.js';
import { type FootnoteArea, footnoteAreaHeight } from './footnote-area.js';
import { forcedLinesKey } from './forced-lines.js';
import {
  type IncrementalResult,
  layoutSectionIncrementally,
  type SectionLayout,
} from './incremental-layout.js';
import { insertedTexts } from './inserted-texts.js';
import { type PageMetric, pageMetric } from './page-metric.js';
import {
  footnoteArea,
  type PageRegionName,
  roomsFor,
  type SectionRegions,
  sectionRegions,
} from './page-regions.js';
import { cited, sectionPlaces } from './section-places.js';
import { createShownFootnotes, type ShownFootnotes } from './shown-footnotes.js';
import type { PagesTextEngine } from './text-engine-types.js';

/**
 * A section's page height inside its margins, in CSS pixels. Its header, footer and footnotes take
 * their room from it.
 */
export type SectionPageHeight = number | ((section: ProseMirrorNode, index: number) => number);

/** The layout rules, the same for every section or by section, as a section's settings may ask. */
export type SectionLayoutRules =
  LayoutRules | ((section: ProseMirrorNode, index: number) => LayoutRules);

/** How a whole document is laid out. */
export interface DocumentLayoutOptions {
  pageHeight: SectionPageHeight;
  rules?: SectionLayoutRules | undefined;
  /** Overrides the engine template's footnote numbering for measurement and placement. */
  footnoteNumbering?: 'document' | 'page' | undefined;
  /** Receives each page laid out: the height its blocks take and the height it has for them. */
  onPage?: ((page: PageMetric) => void) | undefined;
  /**
   * Receives each section laid out, with how many of its blocks the engine laid out rather than
   * kept, and how many of its pages were laid out rather than reused.
   */
  onSection?: ((section: SectionReport) => void) | undefined;
  /** Where each section's layout is kept, so the next layout reuses the pages a change leaves. */
  memory?: LayoutMemory | undefined;
  /** Lays every block out, with no DOM (DOCE-PAGINATION-11.1). */
  engine: PagesTextEngine;
  /**
   * Receives why a layout stopped before its page numbers settled: its lists of contents' digits,
   * or the page count its headers and footers show, after their last pass.
   */
  onUnsettled?: ((reason: string) => void) | undefined;
  /**
   * The blocks laid out, when they are not the state's own: its document with deleted blocks'
   * copies between them (`withDeletedCopies`). Its regions are the state's.
   */
  shown?: ProseMirrorNode | undefined;
}

/** What a layout did in one section. */
export interface SectionReport {
  readonly blocksMeasured: number;
  readonly pagesLaidOut: number;
  readonly pages: number;
  /** The height the engine gave each top-level block of its page content, whole, in order. */
  readonly heights: readonly number[];
  /** Its header or footer, when taller than a third of the page's text height, which cuts it off. */
  readonly clipped: readonly PageRegionName[];
}

/** What a layout read from a page, kept with it for a later layout that reuses it. */
interface PageKept {
  readonly metric: PageMetric;
  /** The footnotes it cites, under the suggestions the markup hides. */
  readonly cited: readonly string[];
}

/** The sections' layouts a document was laid out with, for the next layout to reuse. */
export interface LayoutMemory {
  sections: SectionLayout<PageKept>[];
  /** The page counts the last layout's regions took room for. */
  pages?: readonly number[] | undefined;
}

/** A memory for layouts, empty until the first. */
export function createLayoutMemory(): LayoutMemory {
  return { sections: [] };
}

interface SectionFill {
  readonly blocks: readonly LayoutBlock[];
  readonly area: FootnoteArea | null;
  /** The section's page height inside its margins, before its regions take their room. */
  readonly pageHeight: number;
  /** The room the header and the footer take on each page. */
  readonly regions: SectionRegions;
  readonly rules: LayoutRules | undefined;
  /** The entries no marker cites, which its first page holds (`strandedFootnotes`). */
  readonly stranded: readonly string[];
}

// Where a pass lays a section out: the number of its first page through the document, the
// document's page count it assumes, and the footnotes whose entries an earlier page holds.
interface SectionStart {
  readonly page: number;
  /** The page counts the regions take room for: each page the most any of them needs. */
  readonly pages: readonly number[];
  readonly shown: ShownFootnotes;
}

// A number for each set of layout rules, so a section laid out under other rules is laid out again.
const ruleIds = new WeakMap<LayoutRules, number>();
let rulesSeen = 0;
function rulesId(rules: LayoutRules | undefined): number {
  if (!rules) return 0;
  if (!ruleIds.has(rules)) ruleIds.set(rules, (rulesSeen += 1));
  return ruleIds.get(rules) ?? 0;
}

// What a section's page heights depend on besides its blocks, as a key: its page height, its
// layout rules, its footnotes and, where its regions show them, its first page's number and the
// page count.
function fillKey(
  fill: SectionFill,
  start: Pick<SectionStart, 'page' | 'pages'>,
  perPage: boolean,
): string {
  const last = fill.area?.last;
  const entries = fill.area
    ? [...fill.area.entries].map(([id, height]) => `${id}:${height}:${last?.get(id) ?? ''}`)
    : [];
  const { reads } = fill.regions;
  const numbers = `${reads.current ? start.page : '-'}/${reads.total ? start.pages.join(',') : '-'}`;
  const head = [fill.pageHeight, rulesId(fill.rules), numbers, perPage, fill.area?.overhead ?? '-'];
  return [...head, ...entries, `stranded:${fill.stranded.join(',')}`].join('|');
}

function layoutSection(
  fill: SectionFill,
  start: SectionStart & { readonly previous: SectionLayout<PageKept> | undefined },
  options: DocumentLayoutOptions,
): { result: IncrementalResult<PageKept>; metrics: PageMetric[] } {
  const perPage = options.footnoteNumbering === 'page';
  const hidden = options.engine.hiddenSuggestion();
  const { area, regions } = fill;
  const { shown } = start;
  const rooms: ReturnType<typeof roomsFor>[] = [];
  const roomOn = (index: number) => {
    const room = rooms[index] ?? roomsFor(regions, start.page + index, start.pages);
    rooms[index] = room;
    return room;
  };
  const baseHeight = (index: number) => {
    const room = roomOn(index);
    return fill.pageHeight - room.header - room.footer;
  };
  const pageHeight = (blocks: readonly LayoutBlock[], index: number) => {
    if (!area) return baseHeight(index);
    const fresh = cited(blocks, { skip: perPage ? undefined : (id) => shown.has(id), hidden });
    const held = index === 0 ? [...fresh, ...fill.stranded] : fresh;
    return baseHeight(index) - footnoteAreaHeight(area, held);
  };
  const measuredPage = (page: readonly LayoutBlock[], index: number): PageKept => {
    const available = pageHeight(page, index);
    const footnotes = baseHeight(index) - available;
    const metric = pageMetric(page, { available, ...roomOn(index), footnotes });
    return { metric, cited: cited(page, { hidden }) };
  };
  const metrics: PageMetric[] = [];
  const result = layoutSectionIncrementally({
    blocks: fill.blocks,
    key: fillKey(fill, start, perPage),
    previous: start.previous,
    // With footnotes numbered through the document, a page's room depends on those shown before.
    state: () => (area && !perPage ? shown.key : ''),
    geometry: (index) => {
      const { header, footer } = roomOn(index);
      return `${header}/${footer}`;
    },
    next: (queue, index) => layoutNextPage(queue, index, { pageHeight, rules: fill.rules }),
    // A reused page starts in the same state with the same blocks and room, so what was read from
    // it holds: a block holding a suggestion is laid out again in another markup.
    page(page, kept) {
      const read = kept ?? measuredPage(page, metrics.length);
      metrics.push(read.metric);
      for (const id of read.cited) shown.add(id);
      return read;
    },
  });
  return { result, metrics };
}

// The entries with text no marker of a section cites, which its first page holds.
function strandedOf(doc: ProseMirrorNode, at: { content: number; footnotes: number | null }) {
  const area = at.footnotes === null ? null : doc.nodeAt(at.footnotes);
  const content = area?.childCount ? doc.nodeAt(at.content) : null;
  return area && content ? strandedFootnotes(content.children, area.children) : [];
}

// The blocks, footnote area, page height and regions of each section of the state.
function sectionFills(state: EditorState, options: DocumentLayoutOptions) {
  const { engine } = options;
  const laidSoFar = () => engine.stats().laid;
  // The words other plugins draw in its text blocks, such as a comparison's deleted words.
  const inserted = insertedTexts(state, [forcedLinesKey]);
  const shown = options.shown ?? state.doc;
  const contents = shown === state.doc ? null : sectionPlaces(shown);
  return sectionPlaces(state.doc).map((place, index) => {
    const { section, content, footnotes } = place;
    const height = options.pageHeight;
    const pageHeight = typeof height === 'function' ? height(section, index) : height;
    const scope = (section.attrs.sectionName as string | null | undefined) ?? null;
    const at = { scope, engine };
    const regions = sectionRegions(state, at, place);
    const before = laidSoFar();
    const rules =
      typeof options.rules === 'function' ? options.rules(section, index) : options.rules;
    const shownContent = contents ? contents[index]?.content : content;
    const contentNode = shownContent === undefined ? null : shown.nodeAt(shownContent);
    const blocks = contentNode ? engine.measureContent(contentNode, scope, inserted) : [];
    const blocksMeasured = laidSoFar() - before;
    const area = footnoteArea(state, footnotes, at);
    const stranded = strandedOf(state.doc, { content, footnotes });
    const fill: SectionFill = { blocks, area, pageHeight, regions, rules, stranded };
    return { fill, blocksMeasured };
  });
}

// Passes at most this many times over a document whose regions show the page count: with the count
// the pass before came to, and from the second on, if that is not the count it comes to, leaving
// room for every count tried, so a count that flips between two values never leaves a region more
// text than its room.
const COUNT_PASSES = 3;

type SectionFills = ReturnType<typeof sectionFills>;

// One pass over the document's sections, assuming a page count: each section's layout and the
// number of its first page.
function layoutPass(
  fills: SectionFills,
  at: {
    readonly pages: readonly number[];
    readonly previous: readonly (SectionLayout<PageKept> | undefined)[];
  },
  options: DocumentLayoutOptions,
) {
  const shown = createShownFootnotes();
  let page = 1;
  const starts: number[] = [];
  const laid = fills.map(({ fill }, index) => {
    starts.push(page);
    const start = { page, pages: at.pages, shown, previous: at.previous[index] };
    const section = layoutSection(fill, start, options);
    page += section.result.pages.length;
    return section;
  });
  return { laid, starts, counted: page - 1 };
}

// Whether every page a pass laid out, assuming page counts, gives its regions the same room under
// the count it came to, so the pass holds for that count alone too.
function holds(
  fills: SectionFills,
  pass: ReturnType<typeof layoutPass>,
  assumed: readonly number[],
) {
  return fills.every(({ fill }, index) => {
    if (!fill.regions.reads.total) return true;
    const first = pass.starts[index] ?? 1;
    const count = pass.laid[index]?.result.pages.length ?? 0;
    for (let page = first; page < first + count; page += 1) {
      const before = roomsFor(fill.regions, page, assumed);
      const after = fill.regions.on(page, pass.counted);
      if (before.header !== after.header || before.footer !== after.footer) return false;
    }
    return true;
  });
}

// The document laid out until the page counts its regions took room for hold the count it came to,
// with the pages each section laid out over all passes. The count is drawn as the pages come to it.
function settlePasses(fills: SectionFills, options: DocumentLayoutOptions) {
  const readsTotal = fills.some(({ fill }) => fill.regions.reads.total);
  let previous: readonly (SectionLayout<PageKept> | undefined)[] = options.memory?.sections ?? [];
  let pages: readonly number[] = options.memory?.pages ?? [0];
  // The counts layouts came to; a first layout's guess of none is not one.
  const tried = new Set(options.memory?.pages ?? []);
  const laidOut = fills.map(() => 0);
  let pass = layoutPass(fills, { pages, previous }, options);
  let settled = false;
  for (let count = 1; ; count += 1) {
    pass.laid.forEach(({ result }, index) => {
      laidOut[index] = (laidOut[index] ?? 0) + result.pagesLaidOut;
    });
    if (!readsTotal || pages.includes(pass.counted)) settled = true;
    else if (holds(fills, pass, pages)) [settled, pages] = [true, [pass.counted]];
    if (settled || count >= COUNT_PASSES) break;
    tried.add(pass.counted);
    pages = count === 1 ? [pass.counted] : [...tried].sort((a, b) => a - b);
    previous = pass.laid.map(({ result }) => result.layout);
    pass = layoutPass(fills, { pages, previous }, options);
  }
  // Each section's layout, kept for the page counts it holds for.
  const perPage = options.footnoteNumbering === 'page';
  const layouts = pass.laid.map(({ result }, index) => {
    const fill = settled ? fills[index]?.fill : undefined;
    const start = { page: pass.starts[index] ?? 1, pages };
    return fill ? { ...result.layout, key: fillKey(fill, start, perPage) } : result.layout;
  });
  return { pass, laidOut, layouts, pages, settled };
}

// Passes at most this many times over a document with a list of contents or a page variable in its
// text, each time with room for one more digit in their page numbers, as long as the pages it comes
// to need more.
const DIGIT_PASSES = 3;

// The document laid out with its lists of contents' page boxes and its text's page variables'
// boxes keeping room for the digits of the page count it comes to (DOCE-PAGINATION-10.11, 11.13).
// Every layout starts from the least room, so the pages are the same whatever was laid out before,
// and the room only grows.
function settleDigits(state: EditorState, options: DocumentLayoutOptions) {
  const { engine } = options;
  let digits = engine.pageDigits(0);
  let fills = sectionFills(state, options);
  let settled = settlePasses(fills, options);
  if (!(hasContents(state.doc) || hasBodyPageVariable(state.doc))) return { fills, settled };
  for (let count = 1; ; count += 1) {
    const needed = engine.pageDigits(Math.max(settled.pass.counted, 10 ** (digits - 1)));
    if (needed === digits) break;
    if (count >= DIGIT_PASSES) {
      options.onUnsettled?.(
        `page numbers need ${String(needed)} digits after ${String(count)} passes`,
      );
      engine.pageDigits(10 ** (digits - 1));
      break;
    }
    digits = needed;
    fills = sectionFills(state, options);
    settled = settlePasses(fills, options);
  }
  return { fills, settled };
}

/**
 * The pages of each section of the whole document a state holds, as `projectDocument` takes them:
 * every block laid out by the engine, those it kept reused, and each page short by its header's,
 * its footer's and its footnote entries' heights, each laid out with the page's own number and the
 * page count.
 */
export function layoutDocument(state: EditorState, options: DocumentLayoutOptions): SectionPages[] {
  const { memory, engine } = options;
  const numbering = options.footnoteNumbering ?? resolveFootnoteSettings(engine.template).numbering;
  engine.number(state.doc, numbering);
  const { fills, settled } = settleDigits(state, { ...options, footnoteNumbering: numbering });
  const { pass, laidOut, layouts, pages } = settled;
  if (!settled.settled)
    options.onUnsettled?.(`the page count moved after ${String(COUNT_PASSES)} passes`);
  pass.laid.forEach(({ result, metrics }, index) => {
    for (const metric of metrics) options.onPage?.(metric);
    const pagesLaidOut = laidOut[index] ?? 0;
    const blocksMeasured = fills[index]?.blocksMeasured ?? 0;
    const heights = fills[index]?.fill.blocks.map((block) => block.height) ?? [];
    const clipped = fills[index]?.fill.regions.clipped() ?? [];
    const count = result.pages.length;
    options.onSection?.({ blocksMeasured, pagesLaidOut, pages: count, heights, clipped });
  });
  if (memory) {
    memory.sections = layouts;
    memory.pages = pages;
  }
  return pass.laid.map(({ result }) => result.pages.map((page) => page.map((block) => block.node)));
}

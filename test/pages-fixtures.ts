// Laid-out pages for the tests of what draws them: a pages' document of sections and pages, a text
// layout engine that breaks lines every few characters, and a pages' state drawn on its lines.

import type { Attrs, Node } from 'prosemirror-model';
import { EditorState, type Plugin } from 'prosemirror-state';
import { PAGE_VARIABLES } from '../src/layout-engine/body-variables.js';
import type { TextLine } from '../src/layout-engine/line-table.js';
import { type ReservedBox, reservedBoxes } from '../src/layout-engine/reserved-boxes.js';
import { BASE_TEMPLATE } from '../src/model/templates/base-template.js';
import { forcedLines } from '../src/pagination/forced-lines.js';
import type { LayoutInputs } from '../src/pagination/layout-inputs.js';
import { createPageMetrics } from '../src/pagination/layout-marks.js';
import { createPageVariables } from '../src/pagination/page-variables.js';
import type { TextEngineHolder } from '../src/pagination/text-engine-holder.js';
import type { DrawnLines, PagesTextEngine } from '../src/pagination/text-engine-types.js';
import { isFunction } from '../src/utils/value-guards.js';
import type { Writable } from '../src/utils/writable.js';
import { documentSchema } from './document-markup.js';

/** A node of the document schema. */
export function node(name: string, attrs: Attrs | null, content?: Node[]) {
  const type = documentSchema.nodes[name];
  if (!type) throw new Error(name);
  return type.create(attrs, content);
}

/** What a page's header and footer hold, and the page's number and count they show. */
export interface PageRegions {
  readonly header?: Node[];
  readonly footer?: Node[];
  /** The footnote area's entries. */
  readonly footnotes?: Node[];
  readonly pageNumber?: number;
  readonly totalPages?: number;
}

/** A page with its regions, numbered as a layout numbers them. */
export function page(blocks: Node[], regions: PageRegions = {}) {
  const numbers = { pageNumber: regions.pageNumber ?? 1, totalPages: regions.totalPages ?? 1 };
  return node('page', null, [
    node('page_header', numbers, regions.header ?? []),
    node('page_content', null, blocks),
    node('page_footnotes', null, regions.footnotes ?? []),
    node('page_footer', numbers, regions.footer ?? []),
  ]);
}

/** A pages' document of one section. */
export const pagesDocument = (pages: Node[], sectionName: string | null = null) =>
  node('doc', null, [node('page_section', { sectionName }, pages)]);

/** Sections with distinct body, header and footer text for selection tests. */
export function documentWithRegions(...bodies: string[]): Node {
  const paragraph = (text: string) => node('paragraph', null, [documentSchema.text(text)]);
  return node(
    'doc',
    null,
    bodies.map((body, index) =>
      node('page_section', null, [
        page([paragraph(body)], {
          header: [paragraph(`Header ${String(index + 1)}`)],
          footer: [paragraph(`Footer ${String(index + 1)}`)],
        }),
      ]),
    ),
  );
}

/** How the stub engine lays lines out. */
export interface StubEngineOptions {
  /** Characters on a line. */
  readonly perLine?: number;
  /** The height of each top-level block it lays out (`measureBlock`), or a block's own height. */
  readonly blockHeight?: number | ((node: Node) => number);
  readonly left?: number;
  readonly justify?: boolean;
  readonly headings?: ReadonlyMap<number, string>;
  /** Clusters given a reserved box 16px wide (DOCE-PAGINATION-12.4). */
  readonly reserved?: ReadonlySet<string>;
  /** The width of code's gutter, which the lines are inset by (DOCE-PAGINATION-11.2). */
  readonly inset?: number;
  /** The width of the box each page variable in the text takes (DOCE-PAGINATION-11.13). */
  readonly pageBox?: number;
}

/** An engine that breaks a block's content every `perLine` characters, each line 10px of 100px. */
// The boxes of a block's page variables, each a width wide.
function pageBoxes(block: Node, width: number | undefined): ReservedBox[] {
  const boxes: ReservedBox[] = [];
  block.forEach((child, from) => {
    const key = String(child.attrs.variableKey ?? '');
    if (width !== undefined && child.type.name === 'template_variable' && PAGE_VARIABLES.has(key))
      boxes.push({ from, to: from + child.nodeSize, width });
  });
  return boxes;
}

/** The inputs a stub engine reports. */
export const STUB_INPUTS: LayoutInputs = {
  fonts: '',
  generics: '',
  pretext: '',
  shaper: '',
  math: '',
  template: '',
  language: '',
  markup: 'all',
  codeLineNumbers: 'off',
  segmentation: '',
  rules: '',
  hostViews: '',
  refusedTextAtoms: '',
};

/** What an engine reads when nothing is numbered, sized or served, as a fake's defaults. */
export const ENGINE_DEFAULTS = {
  fonts: () => null,
  language: '',
  digits: () => 3,
  contentsKeyOf: () => '',
  numbersVersion: () => 0,
  mathVersion: () => 0,
  atomsVersion: () => 0,
  hiddenSuggestion: () => null,
  sizedType: () => false,
  objectOf: () => null,
  objectsVersion: () => 0,
} satisfies Partial<PagesTextEngine>;

export function stubEngine(options: StubEngineOptions = {}): PagesTextEngine {
  const perLine = options.perLine ?? 10;
  let laid = 0;
  const seen = new WeakSet<Node>();
  return {
    template: BASE_TEMPLATE,
    ...ENGINE_DEFAULTS,
    inputs: () => STUB_INPUTS,
    number: () => undefined,
    numbering: () => ({ headings: options.headings ?? new Map(), paragraphs: new Map() }),
    measureBlock: (node) => {
      // Each node laid out once, as the engine keeps a block by its node.
      if (!seen.has(node)) laid += 1;
      seen.add(node);
      return {
        node,
        height: isFunction(options.blockHeight)
          ? options.blockHeight(node)
          : (options.blockHeight ?? 20),
        marginTop: 0,
        marginBottom: 0,
      };
    },
    measureContent(content, scope, inserted) {
      return content.children.map((node) => this.measureBlock(node, scope, inserted));
    },
    pageDigits: () => 3,
    contentsDrawn: () => null,
    measureRegion: () => null,
    regionLines: () => new Map(),
    objectBoxes: () => new Map(),
    nestedLines(container, scope) {
      const found = new Map<Node, DrawnLines>();
      container.descendants((child) => {
        if (!child.isTextblock) return true;
        const table = this.lines(child, { scope });
        if (table) found.set(child, table);
        return false;
      });
      return found;
    },
    lines(block) {
      const size = block.content.size;
      const lines: TextLine[] = [];
      for (let from = 0; from < size || lines.length === 0; from += perLine) {
        const to = Math.min(size, from + perLine);
        const end = to < size ? 'wrap' : 'end';
        lines.push({ from, to, width: 10, left: options.left ?? 0, top: 0, height: 20, end });
      }
      const table: Writable<DrawnLines> = {
        width: 100,
        lines,
        height: lines.length * 20,
        overhead: 0,
        justify: options.justify ?? false,
      };
      if (options.inset) table.inset = options.inset;
      const reserved = options.reserved;
      const boxes = pageBoxes(block, options.pageBox);
      if (!reserved) return boxes.length ? { ...table, reserved: boxes } : table;
      const text = block.textBetween(0, size, '\ufffc', '\ufffc');
      const reserve = (cluster: string) => (reserved.has(cluster) ? 16 : null);
      return { ...table, reserved: reservedBoxes(text, { offset: 0, font: '', reserve }) };
    },
    insertedReserved(_node, _scope, word) {
      const reserved = options.reserved;
      const reserve = (cluster: string) => (reserved?.has(cluster) ? 16 : null);
      return reserved ? reservedBoxes(word, { offset: 0, font: '', reserve }) : [];
    },
    mathPending: () => null,
    mathOf: () => null,
    stats: () => ({ laid, refused: 0, reasons: new Map() }),
    destroy: () => undefined,
  };
}

/** A pages' state drawn on the engine's lines, with page variables, as the pages' view has it. */
export function pagesState(doc: Node, engine: PagesTextEngine | null, plugins: Plugin[] = []) {
  const source = { engine: () => engine, version: () => 0 };
  return EditorState.create({
    doc,
    plugins: [createPageMetrics(), forcedLines(source), createPageVariables(), ...plugins],
  });
}

/** A layout engine held as a projection's (`PagedProjectionOptions.textEngine`), loaded at once. */
export function heldEngine(engine: PagesTextEngine): TextEngineHolder {
  return {
    engine: () => engine,
    version: () => 0,
    loaded: Promise.resolve(),
    failure: () => null,
    destroy: () => undefined,
  };
}

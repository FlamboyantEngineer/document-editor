// A stand-in for the text layout engine in block geometry tests: every character is 6px wide,
// lines break at the width, and each kind of text block has its own line height and margins, so
// a test can work out every height by hand.

import type { Attrs, Node as ProseMirrorNode, Schema } from 'prosemirror-model';
import { type AtomMeasurer, createAtomCache } from '../src/layout-engine/atoms.js';
import { createBlockLayout } from '../src/layout-engine/blocks/block-layout.js';
import { PAGE_DIGITS } from '../src/layout-engine/blocks/contents.js';
import { blockMetrics } from '../src/layout-engine/blocks/metrics.js';
import type { BlockTextLayout, KeptParts } from '../src/layout-engine/blocks/types.js';
import type { LineTable } from '../src/layout-engine/line-table.js';
import type { MathRecorder } from '../src/layout-engine/math-atoms.js';
import type { TemplateFile } from '../src/model/index.js';
import { BASE_TEMPLATE } from '../src/model/templates/base-template.js';

/** Each character's width in the stand-in. */
export const CHARACTER_WIDTH = 6;

/** The stand-in's line height and margins for a text block type. */
export interface StandInStyle {
  readonly line: number;
  readonly marginTop: number;
  readonly marginBottom: number;
  readonly padding?: number;
}

/** The stand-in's line height and margins for each text block type. */
export const TEXT_STYLES: ReadonlyMap<string, StandInStyle> = new Map([
  ['paragraph', { line: 18, marginTop: 0, marginBottom: 8 }],
  ['heading', { line: 26, marginTop: 20, marginBottom: 10 }],
  ['code_block', { line: 15, marginTop: 10, marginBottom: 10, padding: 8 }],
  ['table_caption', { line: 16, marginTop: 0, marginBottom: 0 }],
  ['figure_caption', { line: 16, marginTop: 0, marginBottom: 0 }],
  ['code_caption', { line: 16, marginTop: 0, marginBottom: 0 }],
  ['footnote_entry', { line: 14, marginTop: 0, marginBottom: 0 }],
]);

function styleOf(node: ProseMirrorNode) {
  const style = TEXT_STYLES.get(node.type.name);
  if (!style) throw new Error(`no stand-in style for ${node.type.name}`);
  return style;
}

/** The stand-in's lines: as many characters as fit the width on each, at least one line. */
export function standInLines(node: ProseMirrorNode, width: number, prefix = ''): LineTable {
  const style = styleOf(node);
  const padding = style.padding ?? 0;
  const content = Math.max(1, width - 2 * padding);
  const perLine = Math.max(1, Math.floor(content / CHARACTER_WIDTH));
  const size = node.content.size;
  const count = Math.max(1, Math.ceil((prefix.length + size) / perLine));
  const start = (index: number) => Math.min(size, Math.max(0, index * perLine - prefix.length));
  const lines = Array.from({ length: count }, (_, index) => {
    const from = start(index);
    const to = index === count - 1 ? size : start(index + 1);
    return {
      from,
      to,
      width: Math.min(content, (to - from) * CHARACTER_WIDTH),
      left: 0,
      top: index * style.line,
      height: style.line,
      end: index === count - 1 ? ('end' as const) : ('wrap' as const),
    };
  });
  return { width: content, lines, height: count * style.line, overhead: 2 * padding };
}

/** The stand-in text layout; `refuse` names block types it cannot lay out. */
export function standInTextLayout(refuse: readonly string[] = []): BlockTextLayout {
  return {
    typography: (node) => {
      const { marginTop, marginBottom } = styleOf(node);
      return { marginTop, marginBottom };
    },
    layoutText: (node, place) =>
      refuse.includes(node.type.name)
        ? { ok: false, reason: `${node.type.name} is not supported by the stand-in` }
        : {
            ok: true,
            // A footnote number stands before the text with a space, as characters of the line.
            table: standInLines(
              node,
              place.width,
              (place.prefix ?? place.label ?? '') +
                (place.footnoteNumber ? `${place.footnoteNumber} ` : ''),
            ),
          },
    // Ten pixels a character.
    textWidth: (text) => text.length * 10,
    contentsTextWidth: (text) => text.length * 10,
    // Lists of contents are not laid out by the stand-in.
    layoutContentsRow: () => ({ ok: false, reason: 'a list of contents row is not supported' }),
    layoutContentsText: () => ({ ok: false, reason: 'a list of contents text is not supported' }),
  };
}

/** Block geometry over the stand-in, a template and an atom measurer. */
// The stand-in's math measurer: every equation 120px wide, 30px above its baseline and 10px below.
const STAND_IN_MATH: AtomMeasurer = () => ({
  width: 120,
  height: 40,
  baseline: 30,
  math: {
    math: {
      width: 120,
      ascent: 30,
      descent: 10,
      svg: { tag: 'svg', attrs: {}, children: [] },
      missing: '',
    },
  },
});

export function standInBlockLayout({
  template = BASE_TEMPLATE,
  measure = STAND_IN_MATH,
  refuse = [],
  labelOf,
  footnoteOf,
  onMath,
  equationOf,
  text = standInTextLayout(refuse),
  kept,
}: {
  template?: TemplateFile;
  measure?: AtomMeasurer;
  refuse?: readonly string[];
  labelOf?: (caption: ProseMirrorNode) => string | undefined;
  footnoteOf?: (entry: ProseMirrorNode) => string | undefined;
  onMath?: MathRecorder;
  equationOf?: (equation: ProseMirrorNode) => string | undefined;
  /** The text layout, the stand-in's by default. */
  text?: BlockTextLayout;
  /** Where cells and items holding only text are kept (DOCE-PAGINATION-11.17); none by default. */
  kept?: KeptParts;
} = {}) {
  const atoms = createAtomCache({ measure });
  const layout = createBlockLayout({
    text,
    atoms,
    metrics: (scope) => blockMetrics(template, scope),
    // The stand-in shows no list of contents.
    contentsOf: () => undefined,
    pageDigits: () => PAGE_DIGITS,
    labelOf,
    footnoteOf,
    onMath,
    equationOf,
    kept,
  });
  return { layout, atoms };
}

/** Builds nodes of the document schema for block geometry tests. */
export function blockBuilders(schema: Schema) {
  const text = (length: number, character = 'a') => schema.text(character.repeat(length));
  const node = (type: string, attrs: Attrs | null, content: ProseMirrorNode[] = []) =>
    schema.node(type, attrs, content);
  return {
    node,
    paragraph: (length: number) => node('paragraph', null, length ? [text(length)] : []),
    heading: (length: number, level = 1) => node('heading', { level }, [text(length)]),
    code: (length: number, attrs: Attrs | null = null) =>
      node('code_block', attrs, [text(length, 'x')]),
    item: (...content: ProseMirrorNode[]) => node('list_item', null, content),
    list: (...items: ProseMirrorNode[]) => node('bullet_list', null, items),
    cell: (length: number, attrs: Attrs | null = null) =>
      node('table_cell', attrs, [node('paragraph', null, [text(length)])]),
    row: (...cells: ProseMirrorNode[]) => node('table_row', null, cells),
    table: (attrs: Attrs | null, ...rows: ProseMirrorNode[]) => node('table', attrs, rows),
    caption: (type: string, length: number) => node(type, null, length ? [text(length, 'c')] : []),
  };
}

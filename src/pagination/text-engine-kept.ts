// What the pages' text layout engine keeps by node (DOCE-PAGINATION-11.1): each top-level block's
// layout and each text block's lines, until what they depend on changes. A result laid out with a
// provisional atom, such as math before its typeset answer, is never kept (DOCE-PAGINATION-12.13).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { createBlockLayout } from '../layout-engine/blocks/block-layout.js';
import { noRoom } from '../layout-engine/blocks/context.js';
import type { ObjectBox } from '../layout-engine/blocks/types.js';
import { insertedKey } from '../layout-engine/inserted-text.js';
import { paragraphPlacementKey } from '../layout-engine/numbers.js';
import type { createTextLayout } from '../layout-engine/text-layout.js';
import type { LayoutBlock } from '../model/index.js';
import type { ContentsLists } from './contents-lists.js';
import { refusedAsDrawn, reportUnplacedWords } from './host-rules.js';
import { blockInsertedKey, type InsertedTexts } from './inserted-texts.js';
import { blockPlace, type LayoutScope, layoutScopeKey } from './layout-scope.js';
import { markerKey, type NodeNumbers } from './node-numbers.js';
import type { createObjectRecorder } from './object-recorder.js';
import { partId } from './part-ids.js';
import type { DrawnLines, PagesTextEngine } from './text-engine-types.js';

interface KeptBlock {
  readonly key: string;
  readonly block: LayoutBlock;
  /** The numbers and scope it was laid out under, with no inserted words; null with some. */
  readonly plain: { readonly counted: object; readonly scope: string } | null;
  /** The figure and table boxes it was laid out with (DOCE-PAGINATION-10.12). */
  readonly boxes: ReadonlyMap<ProseMirrorNode, ObjectBox>;
}

/** No figure or table boxes. */
const NO_BOXES: ReadonlyMap<ProseMirrorNode, ObjectBox> = new Map();

interface KeptLines {
  readonly key: string;
  readonly table: DrawnLines | null;
}

/** What a kept result's key reads, and how many provisional atoms were sized so far. */
interface KeptInputs {
  readonly widthOf: (scope: string | null) => number;
  readonly numbers: () => NodeNumbers;
  readonly markupKey: (node: ProseMirrorNode) => string;
  readonly variablesKey: (node: ProseMirrorNode) => string;
  /** How many provisional atoms were sized: a result laid out with one is not kept. */
  readonly provisional: () => number;
}

// What `lay` lays out, kept unless a provisional atom was sized while laying it out.
function keptUnlessProvisional<Kept>(
  kept: WeakMap<ProseMirrorNode, Kept>,
  node: ProseMirrorNode,
  { provisional, lay }: { provisional: () => number; lay: () => Kept },
): Kept {
  const before = provisional();
  const laid = lay();
  if (provisional() === before) kept.set(node, laid);
  else kept.delete(node);
  return laid;
}

/** Each text block's lines as the pages draw them, kept by node until what they depend on changes. */
export function keptLines(text: ReturnType<typeof createTextLayout>, inputs: KeptInputs) {
  const { widthOf, numbers, markupKey, variablesKey, provisional } = inputs;
  // The lines read with other plugins' inserted words, as the editor draws them, apart from those
  // read without, as the pages' layout for a print or viewer reads them: neither replaces the other.
  let withWords = new WeakMap<ProseMirrorNode, KeptLines>();
  let plain = new WeakMap<ProseMirrorNode, KeptLines>();
  return {
    forget() {
      withWords = new WeakMap();
      plain = new WeakMap();
    },
    lines(node: ProseMirrorNode, place: Parameters<PagesTextEngine['lines']>[1]) {
      const markers = markerKey(node, numbers().footnoteOf);
      const words = insertedKey(place.inserted);
      const next = place.next ? `|${String(partId(place.next))}` : '';
      const key = `${place.scope ?? ''}|${place.prefix ?? ''}|${paragraphPlacementKey(place.number)}|${markers}|${words}|${markupKey(node)}${variablesKey(node)}${next}`;
      const kept = words ? withWords : plain;
      const found = kept.get(node);
      if (found?.key === key) return found.table;
      const width = widthOf(place.scope);
      const { scope, prefix, number, inserted } = place;
      const continued = place.next ? { next: place.next } : {};
      return keptUnlessProvisional(kept, node, {
        provisional,
        lay: () => {
          const result = text.layoutText(node, {
            width,
            scope,
            prefix,
            number,
            inserted,
            ...continued,
          });
          const justify = text.typography(node, place.scope).align === 'justify';
          return { key, table: result.ok ? { ...result.table, justify } : null };
        },
      }).table;
    },
  };
}

/** What laying a top-level block out reads beside the kept inputs. */
interface BlockInputs extends KeptInputs {
  readonly geometry: ReturnType<typeof createBlockLayout>;
  readonly objects: ReturnType<typeof createObjectRecorder>;
  readonly contents: ContentsLists;
  readonly hostViews: () => ReadonlySet<string>;
  readonly refuse: (node: ProseMirrorNode, reason: string) => void;
  readonly laid: () => void;
  /** Sets the words inserted in the blocks being measured, for the text layout to read. */
  readonly withInserted: <T>(inserted: InsertedTexts, lay: () => T) => T;
  /** Measures a block with no inserted words, keeping its parts under its key (11.17). */
  readonly measuring: <T>(key: string, lay: () => T) => T;
}

/** A section's page content laid out, and what its blocks were laid out under. */
interface KeptContent {
  readonly scope: string;
  readonly counted: NodeNumbers['counted'];
  readonly hostViews: ReadonlySet<string>;
  readonly blocks: readonly LayoutBlock[];
}

/** Each top-level block's layout, kept by node until what it depends on changes. */
export function keptBlocks(inputs: BlockInputs) {
  let kept = new WeakMap<ProseMirrorNode, KeptBlock>();
  let contents = new WeakMap<ProseMirrorNode, KeptContent>();
  const entry = measuring(inputs, () => kept);
  const measure = (node: ProseMirrorNode, scope: LayoutScope, inserted: InsertedTexts) =>
    entry(node, scope, inserted).block;
  // Whether a block's key reads nothing outside its node and the numbering: no list of contents,
  // template variable or suggestion markup, which its node alone decides under the host's rules now:
  // a node holding a type they size reads the markup.
  let alone = new WeakMap<ProseMirrorNode, boolean>();
  const isAlone = (node: ProseMirrorNode) => {
    let found = alone.get(node);
    if (found === undefined) {
      found =
        node.type.name !== 'toc_block' &&
        !inputs.contents.keyOf(node, inputs.numbers().doc) &&
        !inputs.variablesKey(node) &&
        !inputs.markupKey(node);
      alone.set(node, found);
    }
    return found;
  };
  return {
    forget() {
      kept = new WeakMap();
      contents = new WeakMap();
      alone = new WeakMap();
    },
    measure,
    /** The figure and table boxes of the layout kept for a block (DOCE-PAGINATION-10.12). */
    boxesOf: (node: ProseMirrorNode, scope: LayoutScope, inserted: InsertedTexts) =>
      entry(node, scope, inserted).boxes,
    /**
     * A section's page content's blocks, kept by its node while it was laid out under the same
     * numbering, scope and host views, and none of its blocks reads anything outside its node, holds
     * inserted words or was laid out with provisional math (DOCE-PAGINATION-11.15).
     */
    measureContent(content: ProseMirrorNode, scope: LayoutScope, inserted: InsertedTexts) {
      const hostViews = inputs.hostViews();
      const scopeKey = layoutScopeKey(scope);
      const counted = inputs.numbers().counted;
      const plain = !inserted.byBlock.size && !inserted.outside.size;
      const found = contents.get(content);
      if (
        plain &&
        found?.scope === scopeKey &&
        found.counted === counted &&
        found.hostViews === hostViews
      )
        return found.blocks;
      const before = inputs.provisional();
      const blocks: LayoutBlock[] = [];
      let keep = plain;
      // A block alone kept under the same numbers and scope, with no inserted words, has the key it
      // was kept with, so it needs none built. Host views that change forget every kept block.
      content.forEach((node) => {
        const alone = isAlone(node);
        const found = plain && alone ? kept.get(node) : undefined;
        const same = found?.plain?.counted === counted && found.plain.scope === scopeKey;
        blocks.push(found && same ? found.block : measure(node, scope, inserted));
        keep &&= alone;
      });
      if (keep && inputs.provisional() === before && inputs.hostViews() === hostViews)
        contents.set(content, { scope: scopeKey, counted, hostViews, blocks });
      else contents.delete(content);
      return blocks;
    },
  };
}

// Lays a top-level block out, or gives the one kept for its node and key.
function measuring(inputs: BlockInputs, keptOf: () => WeakMap<ProseMirrorNode, KeptBlock>) {
  const { geometry, contents, numbers, variablesKey, widthOf, refuse } = inputs;
  return (node: ProseMirrorNode, scope: LayoutScope, inserted: InsertedTexts): KeptBlock => {
    // Read first: rules that size otherwise forget every kept block.
    const hostViews = inputs.hostViews();
    const kept = keptOf();
    const listed = contents.keyOf(node, numbers().doc) + variablesKey(node);
    // Words inserted outside its text blocks take no room, but are reported when it is laid out.
    const outside = inserted.outside.has(node) ? '!' : '';
    const words = blockInsertedKey(node, inserted) + outside;
    const scopeKey = layoutScopeKey(scope);
    const key = `${scopeKey}|${numbers().keyOf(node)}|${words}|${inputs.markupKey(node)}${listed}`;
    const found = kept.get(node);
    if (found?.key === key) return found;
    const plain = words ? null : { counted: numbers().counted, scope: scopeKey };
    // A block that cannot be laid out is kept as one too, and counted once (DOCE-PAGINATION-14.6).
    const refused = (at: ProseMirrorNode, reason: string) => {
      refuse(at, reason);
      return { key, block: noRoom(node), plain, boxes: NO_BOXES };
    };
    return keptUnlessProvisional(kept, node, {
      provisional: inputs.provisional,
      lay: () => {
        const refusal = refusedAsDrawn(node, hostViews);
        if (refusal) return refused(node, refusal);
        reportUnplacedWords(node, inserted, refuse);
        const lay = () => geometry.layoutBlock(node, blockPlace(scope, widthOf));
        const { laid: result, boxes } = inputs.objects.boxesOf(() =>
          inputs.withInserted(inserted, () => (words ? lay() : inputs.measuring(key, lay))),
        );
        if (!result.ok) return refused(result.node, result.reason);
        inputs.laid();
        return { key, block: result.block, plain, boxes: boxes.size ? boxes : NO_BOXES };
      },
    });
  };
}

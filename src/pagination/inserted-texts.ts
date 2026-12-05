// The words other plugins draw in the pages' text blocks as widgets that are not the document's
// content, such as the deleted words a version comparison marks up in place: each widget marks
// its word in its spec (`insertedText`). The layout engine lays them out on the block's lines
// with its content, word by word, and the forced lines draw each line's break between two of
// them (DOCE-PAGINATION-11.11).

import type { Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model';
import type { EditorState, PluginKey } from 'prosemirror-state';
import { type Decoration, DecorationSet } from 'prosemirror-view';
import { insertedKey, type InsertedText } from '../layout-engine/inserted-text.js';
import { isNumber, isString } from '../utils/value-guards.js';
import type { Writable } from '../utils/writable.js';
import { decorationSpec } from './decoration-parts.js';

/** What a widget drawing an inserted word has in its spec. */
interface InsertedSpec {
  /** The word, with the white space after it. */
  readonly insertedText?: unknown;
  /** The text the word is part of: the words of one text are laid out together. */
  readonly insertedGroup?: unknown;
  /** Whether it is a deleted block's text, on lines of its own before or after the content. */
  readonly alone?: unknown;
  readonly side?: unknown;
  /** The one markup the word shows in, `all` for a suggestion's sign; every markup if none. */
  readonly insertedMarkup?: unknown;
}

/** The words inserted in a state's text blocks, by block. */
export interface InsertedTexts {
  /** Each text block's inserted words, by node. */
  readonly byBlock: ReadonlyMap<ProseMirrorNode, readonly InsertedText[]>;
  /** The top-level blocks of the pages that hold inserted words outside a text block. */
  readonly outside: ReadonlySet<ProseMirrorNode>;
  /** All of them as one key: decorations kept with other words are drawn again. */
  readonly key: string;
}

/** No inserted words. */
export const NO_INSERTED: InsertedTexts = { byBlock: new Map(), outside: new Set(), key: '' };

/** The words active while the engine lays out a block or records a container's geometry. */
export function holdInsertedTexts() {
  let current = NO_INSERTED;
  return {
    current: () => current,
    with: <Result>(inserted: InsertedTexts, lay: () => Result): Result => {
      const previous = current;
      current = inserted;
      try {
        return lay();
      } finally {
        current = previous;
      }
    },
  };
}

const drawsInserted = (spec: InsertedSpec) => isString(spec.insertedText);

// Whether a widget shows in a markup that shows suggestions as decided: not a suggestion's sign.
const showsDecided = (widget: Decoration) => decorationSpec(widget).insertedMarkup !== 'all';

// The widgets found in a set, kept by the set: a plugin whose set is unchanged is not read again.
const found = new WeakMap<DecorationSet, Decoration[]>();
const collected = new WeakMap<
  ProseMirrorNode,
  { widgets: readonly Decoration[]; inserted: InsertedTexts }
>();

function widgetsIn(set: DecorationSet): Decoration[] {
  let widgets = found.get(set);
  if (!widgets) {
    widgets = set.find(undefined, undefined, drawsInserted);
    found.set(set, widgets);
  }
  return widgets;
}

// The widgets drawing inserted words that a state's plugins draw, but for those of `skip`.
function insertedWidgets(state: EditorState, skip: readonly PluginKey[]): Decoration[] {
  const skipped = new Set(skip.map((key) => key.get(state)));
  return state.plugins.flatMap((plugin) => {
    if (skipped.has(plugin)) return [];
    const set: unknown = plugin.props.decorations?.call(plugin, state);
    return set instanceof DecorationSet ? widgetsIn(set) : [];
  });
}

// The top-level block of a page's content that holds a position.
function topLevelBlock($pos: ResolvedPos): { node: ProseMirrorNode; start: number } | null {
  for (let depth = $pos.depth; depth > 0; depth -= 1)
    if ($pos.node(depth - 1).type.name === 'page_content')
      return { node: $pos.node(depth), start: $pos.before(depth) };
  return null;
}

// The widgets of one inserted text, ordered by their sides at the anchor.
function groupedWords(offset: number, words: readonly Decoration[]): InsertedText {
  const specs = words.map(decorationSpec);
  const sides = specs.map((spec) => (isNumber(spec.side) ? spec.side : 0));
  const order = sides.map((_, index) => index).sort((a, b) => (sides[a] ?? 0) - (sides[b] ?? 0));
  const alone = specs[0]?.alone;
  const built: Writable<InsertedText> = {
    offset,
    pieces: order.map((index) => String(specs[index]?.insertedText ?? '')),
    sides: order.map((index) => sides[index] ?? 0),
  };
  if (alone === 'before' || alone === 'after') built.alone = alone;
  return built;
}

/**
 * The words inserted in a state's text blocks by its plugins' widgets, but for `skip`'s, and but
 * for a suggestion's signs in a markup that hides a suggestion (`hides`, DOCE-PAGINATION-11.12).
 */
export function insertedTexts(
  state: EditorState,
  skip: readonly PluginKey[] = [],
  hides: string | null = null,
): InsertedTexts {
  const shown = insertedWidgets(state, skip);
  const widgets = hides === null ? shown : shown.filter(showsDecided);
  if (!widgets.length) return NO_INSERTED;
  // Projection plugins can read a changed decoration set without replacing their own state.
  const kept = collected.get(state.doc);
  if (
    kept?.widgets.length === widgets.length &&
    widgets.every((word, i) => word === kept.widgets[i])
  )
    return kept.inserted;
  const inserted = collectWords(state.doc, widgets);
  collected.set(state.doc, { widgets, inserted });
  return inserted;
}

function collectWords(doc: ProseMirrorNode, widgets: readonly Decoration[]): InsertedTexts {
  const groups = new Map<
    string,
    { node: ProseMirrorNode; start: number; offset: number; words: Decoration[] }
  >();
  const outside = new Map<ProseMirrorNode, number>();
  for (const widget of widgets) {
    const pos = Math.min(widget.from, doc.content.size);
    const $pos = doc.resolve(pos);
    if (!$pos.parent.isTextblock) {
      const block = topLevelBlock($pos);
      if (block) outside.set(block.node, block.start);
      continue;
    }
    const spec = decorationSpec(widget);
    const key = `${String(pos)}|${String(spec.insertedGroup ?? spec.alone ?? '')}`;
    const start = $pos.start();
    const group = groups.get(key) ?? { node: $pos.parent, start, offset: pos - start, words: [] };
    group.words.push(widget);
    groups.set(key, group);
  }
  const byBlock = new Map<ProseMirrorNode, InsertedText[]>();
  const starts = new Map<ProseMirrorNode, number>();
  for (const { node, start, offset, words } of groups.values()) {
    starts.set(node, start);
    byBlock.set(node, [...(byBlock.get(node) ?? []), groupedWords(offset, words)]);
  }
  // Texts at one offset in drawing order, as their sides go.
  for (const texts of byBlock.values())
    texts.sort((a, b) => a.offset - b.offset || (a.sides[0] ?? 0) - (b.sides[0] ?? 0));
  if (!byBlock.size && !outside.size) return NO_INSERTED;
  const locations = [...starts].sort((a, b) => a[1] - b[1]);
  const key = JSON.stringify([
    locations.map(([node, start]) => [start, insertedKey(byBlock.get(node))]),
    [...outside.values()].sort((a, b) => a - b),
  ]);
  return { byBlock, outside: new Set(outside.keys()), key };
}

/** Whether two readings insert the same words in the same blocks, by node. */
export function sameInserted(a: InsertedTexts, b: InsertedTexts): boolean {
  if (a === b) return true;
  if (a.key !== b.key || a.byBlock.size !== b.byBlock.size || a.outside.size !== b.outside.size)
    return false;
  for (const node of a.byBlock.keys()) if (!b.byBlock.has(node)) return false;
  for (const node of a.outside) if (!b.outside.has(node)) return false;
  return true;
}

/** The words inserted in a block and the text blocks inside it, as a key. */
export function blockInsertedKey(node: ProseMirrorNode, inserted: InsertedTexts): string {
  if (!inserted.byBlock.size) return '';
  if (node.isTextblock) return insertedKey(inserted.byBlock.get(node));
  const located: [number, string][] = [];
  node.descendants((child, offset) => {
    const words = inserted.byBlock.get(child);
    if (words) located.push([offset, insertedKey(words)]);
    return !child.isTextblock;
  });
  return located.length ? JSON.stringify(located) : '';
}

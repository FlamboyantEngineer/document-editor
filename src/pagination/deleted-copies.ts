// The document the pages are laid out from while a comparison shows deleted blocks: the canonical
// document with a copy of each deleted block where the comparison draws it, between blocks
// (`deletedBlock` widgets, DOCE-VERSIONS-2.7), so the pages lay each one out as a block of its own
// kind and count its height. A copy is told by its element id (`isDeletedCopy`): numbering passes
// over it, its footnote markers are left out, and joining the pages drops it.

import { Fragment, Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState, PluginKey } from 'prosemirror-state';
import { Transform } from 'prosemirror-transform';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { isObjectBlock } from '../engine/version-objects.js';
import { DELETED_COPY_ID, isDeletedCopy } from '../model/index.js';
import { isNumber } from '../utils/value-guards.js';
import { decorationSpec } from './decoration-parts.js';

interface DeletedBlockSpec {
  readonly deletedBlock?: unknown;
  readonly side?: unknown;
}

const drawsDeletedBlock = (spec: DeletedBlockSpec) => spec.deletedBlock !== undefined;

// Each deleted block's copy, kept by the block, so the engine finds the same node again.
const copies = new WeakMap<ProseMirrorNode, ProseMirrorNode>();
let copied = 0;

// A node without its footnote markers: a deleted block's footnotes have no entry on the pages.
function withoutMarkers(node: ProseMirrorNode): ProseMirrorNode {
  if (node.isLeaf) return node;
  const children: ProseMirrorNode[] = [];
  node.forEach((child) => {
    if (child.type.name !== 'footnote_reference') children.push(withoutMarkers(child));
  });
  return node.copy(Fragment.from(children));
}

// A block with the element id of a copy; a block that takes no element id (a caption's holder)
// with the blocks it holds each given one, so the copy is still told as one (`isDeletedCopy`).
function withCopyId(block: ProseMirrorNode, id: string): ProseMirrorNode {
  if (block.type.spec.attrs?.dataId) {
    return block.type.create({ ...block.attrs, dataId: id }, block.content, block.marks);
  }
  const children: ProseMirrorNode[] = [];
  block.forEach((child, _offset, index) => {
    children.push(child.isText ? child : withCopyId(child, `${id}.${String(index)}`));
  });
  return block.copy(Fragment.from(children));
}

function copyOf(block: ProseMirrorNode): ProseMirrorNode {
  let copy = copies.get(block);
  if (!copy) {
    copied += 1;
    copy = withoutMarkers(withCopyId(block, `${DELETED_COPY_ID}${String(copied)}`));
    copies.set(block, copy);
  }
  return copy;
}

// The widgets drawing deleted blocks that a state's plugins draw, but for those of `skip`.
function deletedBlockWidgets(state: EditorState, skip: readonly PluginKey[]): Decoration[] {
  const skipped = new Set(skip.map((key) => key.get(state)));
  return state.plugins.flatMap((plugin) => {
    if (skipped.has(plugin)) return [];
    const set: unknown = plugin.props.decorations?.call(plugin, state);
    return set instanceof DecorationSet ? set.find(undefined, undefined, drawsDeletedBlock) : [];
  });
}

// Whether two widgets draw the same block at the same place: a set gives a widget it holds deeper
// than its top as another object each time it is read.
const sameWidget = (widget: Decoration, other: Decoration | undefined) =>
  other !== undefined && widget.spec === other.spec && widget.from === other.from;

const kept = new WeakMap<
  ProseMirrorNode,
  { widgets: readonly Decoration[]; shown: ProseMirrorNode }
>();
const sides = (widget: Decoration) => {
  const { side } = decorationSpec(widget);
  return isNumber(side) ? side : 0;
};

/**
 * The document the pages are laid out from: the state's document with a copy of each deleted
 * block its plugins draw between blocks, where they draw it, or the state's document when they draw
 * none. A copy that cannot go there, in a container that cannot hold it, is left out.
 */
export function withDeletedCopies(
  state: EditorState,
  skip: readonly PluginKey[] = [],
): ProseMirrorNode {
  const widgets = deletedBlockWidgets(state, skip);
  if (!widgets.length) return state.doc;
  const before = kept.get(state.doc);
  if (
    before?.widgets.length === widgets.length &&
    widgets.every((widget, index) => sameWidget(widget, before.widgets[index]))
  )
    return before.shown;
  // Later positions first, so the earlier ones stay put; at one position, in drawing order.
  const ordered = [...widgets].sort((a, b) => b.from - a.from || sides(a) - sides(b));
  const tr = new Transform(state.doc);
  let index = 0;
  while (index < ordered.length) {
    const pos = ordered[index]?.from ?? 0;
    const blocks: ProseMirrorNode[] = [];
    for (; ordered[index]?.from === pos; index += 1) {
      const widget = ordered[index];
      const block = widget ? decorationSpec(widget).deletedBlock : undefined;
      if (block instanceof ProseMirrorNode) blocks.push(copyOf(block));
    }
    const $pos = tr.doc.resolve(pos);
    const content = Fragment.from(blocks);
    if ($pos.parent.canReplace($pos.index(), $pos.index(), content)) tr.insert(pos, content);
  }
  kept.set(state.doc, { widgets, shown: tr.doc });
  return tr.doc;
}

const copyDecorationsByDoc = new WeakMap<ProseMirrorNode, DecorationSet>();

// Whether a node is or holds a deleted block's copy, kept by node at every depth: a page document
// typed in is a new node whose other pages and blocks are the nodes they were, so finding its copies
// again reads only the path to the change, not every block of a long list or table.
const holdingCopies = new WeakMap<ProseMirrorNode, boolean>();

function holdsDeletedCopy(node: ProseMirrorNode): boolean {
  if (node.isTextblock || node.isLeaf) return isDeletedCopy(node);
  let holds = holdingCopies.get(node);
  if (holds === undefined) {
    let found = isDeletedCopy(node);
    node.forEach((child) => {
      found ||= holdsDeletedCopy(child);
    });
    holds = found;
    holdingCopies.set(node, holds);
  }
  return holds;
}

/**
 * The decorations of the deleted blocks' copies a page document holds: each copy marked as a
 * deleted block, out of reach of editing (`data-diff-deleted-block`), and each text block in it
 * marked as deleted (`data-diff-change`), for its bar.
 */
export function deletedCopyDecorations(doc: ProseMirrorNode): DecorationSet {
  const known = copyDecorationsByDoc.get(doc);
  if (known) return known;
  const found: Decoration[] = [];
  const bar = (node: ProseMirrorNode, pos: number) =>
    found.push(Decoration.node(pos, pos + node.nodeSize, { 'data-diff-change': 'deletion' }));
  doc.descendants((node, pos) => {
    if (!holdsDeletedCopy(node)) return false;
    if (!isDeletedCopy(node)) return !node.isTextblock;
    // A block held with its caption, such as code, has one bar beside the caption and the block.
    const held = node.type.spec.unstored === true;
    found.push(
      Decoration.node(pos, pos + node.nodeSize, {
        'data-diff-deleted-block': 'true',
        contenteditable: 'false',
        // A block without lines of text of its own is marked whole, with a bar of its height.
        ...(isObjectBlock(node)
          ? { 'data-diff-change': 'deletion', 'data-diff-object': 'deletion' }
          : held
            ? { 'data-diff-change': 'deletion' }
            : {}),
      }),
    );
    if (held) return false;
    if (node.isTextblock && !isObjectBlock(node)) bar(node, pos);
    node.descendants((child, offset) => {
      if (child.isTextblock) bar(child, pos + 1 + offset);
      return !child.isTextblock;
    });
    return false;
  });
  const set = found.length ? DecorationSet.create(doc, found) : DecorationSet.empty;
  copyDecorationsByDoc.set(doc, set);
  return set;
}

import type { Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model';
import { type EditorState, Selection, TextSelection } from 'prosemirror-state';
import type { StepMap } from 'prosemirror-transform';
import { isBodySelection } from '../engine/body-selection.js';
import { addressResolver } from '../engine/presence-address.js';
import { createSectionTextSelection } from '../engine/section-text-selection.js';
import { markRemote } from '../engine/transaction-kind.js';
import { isString } from '../utils/value-guards.js';
import { mapRoomText } from './room-text-map.js';

function uniqueTextblock(doc: ProseMirrorNode, block: ProseMirrorNode): number | null {
  let start: number | null = null;
  let ambiguous = false;
  doc.descendants((node, pos) => {
    if (ambiguous) return false;
    if (node.type === block.type && node.content.eq(block.content)) {
      if (start === null) start = pos + 1;
      else ambiguous = true;
    }
    return !node.isTextblock;
  });
  return ambiguous ? null : start;
}

function keptTextblock(
  $pos: ResolvedPos,
  doc: ProseMirrorNode,
  resolveAddress: ReturnType<typeof addressResolver>,
): number | null {
  const block = $pos.parent;
  if (!block.isTextblock) return null;
  const id = block.attrs.dataId as unknown;
  if (isString(id) && id) return resolveAddress({ elementId: id, offset: 0 });
  return uniqueTextblock($pos.doc, block) === $pos.start() ? uniqueTextblock(doc, block) : null;
}

function restoredSelection(doc: ProseMirrorNode, kept: Selection): Selection {
  if (isBodySelection(kept)) return kept.getBookmark().resolve(doc);
  const resolveAddress = addressResolver(doc);
  const maps = new Map<number, StepMap>();
  const near = ($pos: ResolvedPos) => {
    const start = keptTextblock($pos, doc, resolveAddress);
    const $block = start === null ? null : doc.resolve(start);
    if (!$block?.parent.isTextblock) {
      return Selection.near(doc.resolve(Math.min($pos.pos, doc.content.size)));
    }
    const from = $pos.start();
    const map = maps.get(from) ?? mapRoomText($pos.parent.content, $block.parent.content);
    maps.set(from, map);
    const offset = map.map($pos.parentOffset);
    return Selection.near(doc.resolve($block.pos + offset));
  };
  const head = near(kept.$head);
  if (kept.empty) return head;
  const anchor = near(kept.$anchor);
  return (
    createSectionTextSelection(anchor.$from, head.$from) ??
    TextSelection.between(anchor.$from, head.$from)
  );
}

// A selection with its original scope or as near its original text as the replacement allows.
export function keepRoomSelection(state: EditorState, kept: Selection): EditorState {
  const selection = restoredSelection(state.doc, kept);
  return state.apply(markRemote(state.tr.setSelection(selection)).setMeta('addToHistory', false));
}

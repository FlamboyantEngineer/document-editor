// Captions of the captioned objects, tables, figures and code blocks: finding the object at the
// selection, setting its caption text, and showing or hiding its caption. The caption's label and
// number come from the template and the object's place. A figure's caption is its content, a
// table's or a code block's the caption before it in its `table_figure` or `code_figure`.

import type { Attrs, Node as ProseMirrorNode } from 'prosemirror-model';
import { type Command, type EditorState, NodeSelection } from 'prosemirror-state';
import { CAPTION_HOLDER_TYPES } from '../model/schema/caption-content.js';
import { normalizeCaptionText } from '../model/schema/caption-text.js';

/** The node types that carry a caption. */
const CAPTIONED_TYPES: ReadonlySet<string> = new Set(['table', 'figure', 'code_block']);

/** The captioned object at the selection: selected, or holding it. */
export interface CaptionedObject {
  readonly node: ProseMirrorNode;
  readonly pos: number;
}

// The captioned object a node is, or holds as a table's or a code block's figure, at a position.
function captionedObject(node: ProseMirrorNode, pos: number): CaptionedObject | null {
  if (CAPTION_HOLDER_TYPES.has(node.type.name)) {
    const object = node.lastChild;
    const first = node.firstChild;
    return object && first ? { node: object, pos: pos + 1 + first.nodeSize } : null;
  }
  return CAPTIONED_TYPES.has(node.type.name) ? { node, pos } : null;
}

/** The innermost captioned object selected or holding the selection, or null. */
export function findCaptionedAt(state: EditorState): CaptionedObject | null {
  const { selection } = state;
  if (selection instanceof NodeSelection) {
    const found = captionedObject(selection.node, selection.from);
    if (found) return found;
  }
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const found = captionedObject($from.node(depth), $from.before(depth));
    if (found) return found;
  }
  return null;
}

/**
 * Where a captioned object's caption is: its position and node. A table's or a code block's caption
 * is before it, in its `table_figure` or `code_figure`.
 */
export function findCaptionNode(
  doc: ProseMirrorNode,
  found: CaptionedObject,
): { pos: number; node: ProseMirrorNode } | null {
  if (found.node.type.name === 'figure') {
    const first = found.node.firstChild;
    return first ? { pos: found.pos + 1, node: first } : null;
  }
  const $object = doc.resolve(found.pos);
  const holder = $object.parent;
  const first = holder.firstChild;
  if (!CAPTION_HOLDER_TYPES.has(holder.type.name) || !first) return null;
  return { pos: $object.start(), node: first };
}

// Changes the captioned object's attributes.
function setCaptionAttrs(change: (node: ProseMirrorNode) => Attrs): Command {
  return (state, dispatch) => {
    const found = findCaptionedAt(state);
    if (!found) return false;
    const next = { ...found.node.attrs, ...change(found.node) };
    const same = Object.entries(next).every(([key, value]) => found.node.attrs[key] === value);
    if (same) return false;
    dispatch?.(state.tr.setNodeMarkup(found.pos, undefined, next));
    return true;
  };
}

/**
 * Sets the caption of the captioned object at the selection to a line of plain text, and shows its
 * caption.
 */
export function setCaption(text: string): Command {
  const value = normalizeCaptionText(text);
  const attrs = setCaptionAttrs(() => ({ captionEnabled: true }));
  return (state, dispatch) => {
    const found = findCaptionedAt(state);
    const caption = found ? findCaptionNode(state.doc, found) : null;
    if (!found || !caption) return attrs(state, dispatch);
    if (caption.node.textContent === value && found.node.attrs.captionEnabled !== false)
      return false;
    if (dispatch) {
      const tr = state.tr;
      if (found.node.attrs.captionEnabled === false)
        tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, captionEnabled: true });
      const from = caption.pos + 1;
      const content = value ? state.schema.text(value) : [];
      tr.replaceWith(from, from + caption.node.content.size, content);
      dispatch(tr);
    }
    return true;
  };
}

/** Shows or hides the caption of the captioned object at the selection; toggles it by default. */
export function toggleCaption(shown?: boolean): Command {
  return setCaptionAttrs((node) => ({
    captionEnabled: shown ?? node.attrs.captionEnabled === false,
  }));
}

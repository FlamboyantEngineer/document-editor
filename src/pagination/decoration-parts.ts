// What ProseMirror keeps of a decoration and does not type: whether it is inline, and its kind
// (`type`), which holds a node or inline decoration's attributes and a widget's renderer, shared by
// every copy `find` and mapping make of the decoration. Its spec is typed `any`. Drawing canonical
// decorations on the pages reads them; these readers check what they find instead of asserting it.

import type { Decoration, DecorationAttrs } from 'prosemirror-view';
import { type Fields, isFields, isString } from '../utils/value-guards.js';

const isDecorationAttrs = (value: unknown): value is DecorationAttrs =>
  isFields(value) && Object.values(value).every((each) => each === undefined || isString(each));

/** A decoration's kind: the same object for each copy of one decoration; none if it has none. */
export const decorationKind = (decoration: Decoration): Fields | undefined =>
  'type' in decoration && isFields(decoration.type) ? decoration.type : undefined;

/** Whether a decoration is an inline one. */
export const isInlineDecoration = (decoration: Decoration): boolean =>
  'inline' in decoration && decoration.inline === true;

/** Whether a decoration carries attributes: a node or inline decoration, not a widget. */
export const hasDecorationAttrs = (decoration: Decoration): boolean =>
  decorationKind(decoration)?.attrs !== undefined;

/** A node or inline decoration's attributes; none for a widget. */
export function decorationAttrs(decoration: Decoration): DecorationAttrs | undefined {
  const attrs = decorationKind(decoration)?.attrs;
  return isDecorationAttrs(attrs) ? attrs : undefined;
}

/** A decoration's spec, its fields each still to be read: ProseMirror gives every decoration one. */
export function decorationSpec(decoration: Decoration): Fields {
  const spec: unknown = decoration.spec;
  return isFields(spec) ? spec : {};
}

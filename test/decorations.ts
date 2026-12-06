import { Node as ProseMirrorNode } from 'prosemirror-model';
// What a decoration draws, read for tests from ProseMirror's internal decoration type: the
// attributes of an inline or node decoration and the element a widget's `toDOM` makes.
import type { Decoration } from 'prosemirror-view';
import type { DomAttributes } from '../src/model/schema/dom-attributes.js';
import { isFields, isFunction, isString } from '../src/utils/value-guards.js';
import { expectInstance } from './narrowing.js';

// ProseMirror keeps a decoration's attributes and widget function on its `type`, which its
// typings leave out.
function typeOf(decoration: Decoration) {
  const type: unknown = 'type' in decoration ? decoration.type : undefined;
  return isFields(type) ? type : {};
}

/** The attributes an inline or node decoration sets; undefined for a widget. */
export function decorationAttrsIfAny(decoration: Decoration): DomAttributes | undefined {
  const { attrs } = typeOf(decoration);
  if (!isFields(attrs)) return undefined;
  return Object.fromEntries(
    Object.entries(attrs).flatMap(([name, value]) => (isString(value) ? [[name, value]] : [])),
  );
}

/** The attributes an inline or node decoration sets; none for a widget. */
export const decorationAttrs = (decoration: Decoration): DomAttributes =>
  decorationAttrsIfAny(decoration) ?? {};

// A widget's drawing function, as `Decoration.widget` was given it.
type DrawWidget = <V>(view: V) => Node;
const isDrawWidget = (value: unknown): value is DrawWidget => isFunction(value);

/** The element a widget decoration draws for a view, failing the test for any other decoration. */
export function widgetElement<V>(decoration: Decoration, view: V): Element {
  const { toDOM } = typeOf(decoration);
  if (!isDrawWidget(toDOM)) throw new Error('expected a widget decoration');
  return expectInstance(toDOM(view), Element);
}

/** Whether a decoration's spec value is a document node, such as a deleted block a widget draws. */
export const isProseMirrorNode = (value: unknown): value is ProseMirrorNode =>
  value instanceof ProseMirrorNode;

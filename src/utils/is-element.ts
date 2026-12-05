// Whether something is a DOM node or element, of whichever window made it: `instanceof Element`
// holds only for elements of the window whose `Element` it names.

/** Whether a value, such as an event's target, is a DOM node. */
const isNode = <V>(value: V): value is V & Node =>
  typeof value === 'object' &&
  value !== null &&
  'nodeType' in value &&
  typeof value.nodeType === 'number';

/** Whether a value, such as an event's target, is an element. */
export const isElement = <V>(value: V): value is V & Element =>
  isNode(value) && value.nodeType === 1;

/** The node an event's target is, or null when it is no node (a window, a worker). */
export const nodeOf = (target: EventTarget | null): Node | null => (isNode(target) ? target : null);

/** The element an event's target is, or null when it is no element. */
export const elementOf = (target: EventTarget | null): Element | null =>
  isElement(target) ? target : null;

/** Whether a value, such as an event's target or a view's node, is an HTML element. */
export const isHTMLElement = <V>(value: V): value is V & HTMLElement =>
  isElement(value) && value.namespaceURI === 'http://www.w3.org/1999/xhtml';

/** Whether a value, such as what a widget's renderer drew, is a DOM node. */
export const isDomNode = <V>(value: V): value is V & Node => isNode(value);

// Whether a DOM node is an HTML element, of whichever window made it: `instanceof HTMLElement`
// holds only for elements of the window whose `HTMLElement` it names.

import { isElement } from '../utils/is-element.js';

/** Whether a node, such as one a view draws, is an HTML element: one with an offset box. */
export const isHtmlElement = <V>(value: V): value is V & HTMLElement =>
  isElement(value) && 'offsetWidth' in value;

// Reading a node's or a mark's attribute values. ProseMirror types attributes as `any`; a value is
// read as the kind the schema stores, and anything else as absent.

import { isNumber, isString } from '../utils/value-guards.js';

/** An attribute value when it is a string, or null; for an attribute that holds a string or none. */
export const stringOrNull = <V>(value: V): string | null => (isString(value) ? value : null);

/** An attribute value when it is a list of numbers, such as a cell's column widths, or null. */
export const numbersOrNull = <V>(value: V): number[] | null =>
  Array.isArray(value) && value.every(isNumber) ? value.filter(isNumber) : null;

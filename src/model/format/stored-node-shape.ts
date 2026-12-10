// Whether a value has a stored node's shape, all the way down: what the lenient read keeps whole
// of a node the schema does not know (`kept_block`, `kept_inline`) is written back as it was read.

import { isFields, isString } from '../../utils/value-guards.js';
import type { StoredMark, StoredNode } from './document-format.js';

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/** Whether a value is a stored mark with a type and optional attributes. */
export const isStoredMark = (value: unknown): value is StoredMark =>
  isFields(value) && isString(value.type) && (value.attrs === undefined || isFields(value.attrs));

/** Whether a value is a stored node: a typed record whose content and marks are stored too. */
export const isStoredNode = (value: unknown): value is StoredNode =>
  isFields(value) &&
  isString(value.type) &&
  (value.attrs === undefined || isFields(value.attrs)) &&
  (value.text === undefined || isString(value.text)) &&
  (value.content === undefined || (isList(value.content) && value.content.every(isStoredNode))) &&
  (value.marks === undefined || (isList(value.marks) && value.marks.every(isStoredMark)));

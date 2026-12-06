// The automation lab's batch as the writer typed it: JSON read into automation edits, field by
// field, before the lab hands it to `applyStoredEdits`.

import type { AutomationEdit, EditAddress } from '../../src/document/index.js';
import type { StoredMark, StoredNode } from '../../src/model/index.js';
import { type Fields, isFields, isNumber, isString } from '../../src/utils/value-guards.js';

const isOptional = <V>(value: V, check: (each: V) => boolean) =>
  value === undefined || check(value);

const isStoredMark = (value: unknown): value is StoredMark =>
  isFields(value) && isString(value.type) && isOptional(value.attrs, isFields);

function isContent(value: unknown): value is StoredNode[] {
  return Array.isArray(value) && value.every(isStoredNode);
}

const isStoredNode = (value: unknown): value is StoredNode =>
  isFields(value) &&
  isString(value.type) &&
  isOptional(value.attrs, isFields) &&
  isOptional(value.text, isString) &&
  isOptional(value.content, isContent) &&
  isOptional(value.marks, (marks) => Array.isArray(marks) && marks.every(isStoredMark));

const isEditAddress = (value: unknown): value is EditAddress =>
  isFields(value) &&
  isString(value.elementId) &&
  isOptional(value.from, isNumber) &&
  isOptional(value.to, isNumber) &&
  isOptional(value.expect, isString);

// Whether an edit's fields, besides its `op`, are what the op takes.
const FIELDS = new Map<string, (edit: Fields) => boolean>([
  ['insertText', (edit) => isEditAddress(edit.at) && isString(edit.text)],
  ['replaceText', (edit) => isEditAddress(edit.at) && isString(edit.text)],
  ['deleteText', (edit) => isEditAddress(edit.at)],
  [
    'comment',
    (edit) =>
      (isEditAddress(edit.at) || (Array.isArray(edit.at) && edit.at.every(isEditAddress))) &&
      isString(edit.text),
  ],
  [
    'insertBlocks',
    (edit) =>
      isOptional(edit.before, isString) &&
      isOptional(edit.after, isString) &&
      isContent(edit.content),
  ],
  ['replaceBlock', (edit) => isString(edit.elementId) && isContent(edit.content)],
  ['deleteBlock', (edit) => isString(edit.elementId)],
  ['setAttrs', (edit) => isString(edit.elementId) && isFields(edit.attrs)],
]);

/** Whether a value read from JSON is an automation edit, each field of the kind its op takes. */
export const isAutomationEdit = (value: unknown): value is AutomationEdit => {
  if (!isFields(value) || !isString(value.op)) return false;
  return FIELDS.get(value.op)?.(value) ?? false;
};

/** Whether a value read from JSON is a batch of automation edits. */
export const isAutomationBatch = (value: unknown): value is AutomationEdit[] =>
  Array.isArray(value) && value.every(isAutomationEdit);

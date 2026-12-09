import type { Mark, Schema } from 'prosemirror-model';
import { isAttributedSuggestionMark } from '../model/suggestion-identity.js';
import { type Fields, isFields, isString } from '../utils/value-guards.js';

const review = new Set([
  'insertion',
  'deletion',
  'format_change',
  'comment_highlight',
  'contributor',
  'reference',
]);

// A mark as a format change records it: its type and attributes.
interface RecordedMark {
  readonly type: string;
  readonly attrs: Fields;
}

// A block's formatting a suggestion records, with who suggested it.
interface GuardFormatRecord extends RecordedMark {
  readonly id: string;
  readonly author: string;
}

function isRecordedMark(value: unknown, schema: Schema): value is RecordedMark {
  if (!isFields(value) || !isString(value.type) || !isFields(value.attrs)) return false;
  if (Object.keys(value).some((key) => key !== 'type' && key !== 'attrs') || review.has(value.type))
    return false;
  const type = schema.marks[value.type];
  return (
    type !== undefined &&
    Object.keys(value.attrs).every((key) => Object.hasOwn(type.spec.attrs ?? {}, key))
  );
}

/** Embedded formatting records obey the same declared schema as the content they can restore. */
export function isGuardFormatRecord(value: unknown, schema: Schema): value is GuardFormatRecord {
  if (!isFields(value) || !isString(value.type) || !isFields(value.attrs)) return false;
  if (!isString(value.id) || !value.id || !isString(value.author) || !value.author) return false;
  const type = schema.nodes[value.type];
  return (
    type !== undefined &&
    Object.keys(value).every((key) => ['id', 'author', 'type', 'attrs'].includes(key)) &&
    Object.keys(value.attrs).every((key) => Object.hasOwn(type.spec.attrs ?? {}, key))
  );
}

/** Proposal marks always carry attributable identities and schema-readable formatting records. */
export function isGuardProposalMark(mark: Mark, schema: Schema): boolean {
  if (!['insertion', 'deletion', 'format_change'].includes(mark.type.name)) return true;
  // Who made it and which one it is, as a stored document's reader requires (DOCE-FORMAT-1.4).
  if (!isAttributedSuggestionMark(mark)) return false;
  if (mark.type.name !== 'format_change') return true;
  const before: unknown = mark.attrs.before;
  const changed: unknown = mark.attrs.changed;
  return (
    Array.isArray(before) &&
    before.every((value) => isRecordedMark(value, schema)) &&
    (changed === null ||
      (Array.isArray(changed) &&
        changed.every(
          (name) => isString(name) && !review.has(name) && schema.marks[name] !== undefined,
        )))
  );
}

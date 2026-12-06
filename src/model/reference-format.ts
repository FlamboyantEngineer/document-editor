// How a reference reads: the format key a saved reference renders under, the citation data it keeps,
// and the text a template's format makes of it.
//
// A reference's type is `internal-<kind>` for a target in the same document, or an external type,
// such as `external-document`, for another document. An external reference may also name a target
// inside that document, which refines its format key to `<type>-<kind>`. A host adds its own external
// types through the schema options.

import type { Attrs } from 'prosemirror-model';
import { type Fields, isBoolean, isFields, isMissing, isString } from '../utils/value-guards.js';

/** The kinds of target a reference can point at. */
export const REFERENCE_TARGET_KINDS = [
  'heading',
  'figure',
  'table',
  'codeblock',
  'equation',
] as const;

/** The built-in external reference type: another document. */
export const EXTERNAL_DOCUMENT_REFERENCE_TYPE = 'external-document';

/** The template tokens a reference format may use. */
const FORMAT_TOKENS: ReadonlySet<string> = new Set([
  'ref.numbering',
  'ref.title',
  'ref.revision',
  'doc.numbering',
  'doc.title',
]);
const FORMAT_TOKEN_PATTERN = /\{\{\s*([^{}]+?)\s*\}\}/g;
const MAX_FORMAT_LENGTH = 2000;

/** A document revision, as a major part and an optional minor part. */
export interface StructuredRevision {
  majorRevision: string;
  minorRevision: string | null;
}

/** The target inside a cited document, as it read when it was cited. */
export interface ReferenceTargetBaseline {
  id: string;
  kind: string;
  stable: boolean;
  numbering: string;
  title: string;
  label: string;
}

/** What a citation recorded of the cited document. A revision is a baseline, not a snapshot. */
export interface ReferenceBaseline {
  version: 1;
  documentId: string;
  numbering: string;
  title: string;
  revision: StructuredRevision | null;
  revisionLabel: string;
  revisionId?: string;
  revisionRootId?: string;
  target: ReferenceTargetBaseline | null;
  defaultLabel: string;
  bibliographyLabel?: string;
}

// A recorded field as text, the way earlier documents read it: a string as it is, any other value
// as JavaScript writes it in a template string, and nothing as an empty string.
function textAt(record: Fields, key: string): string {
  const value = record[key];
  if (isMissing(value)) return '';
  return isString(value) ? value : String(value);
}

/** A recorded revision tuple, or null when it has no major part. */
export function normalizeStructuredRevision(source: Fields): StructuredRevision | null {
  const major = textAt(source, 'majorRevision').trim();
  if (!major) return null;
  const minor = textAt(source, 'minorRevision').trim();
  return { majorRevision: major, minorRevision: minor || null };
}

/** The format keys of the internal types and of each external type, with its target kinds. */
export function referenceFormatKeys(externalTypes: readonly string[] = []): string[] {
  const internal = REFERENCE_TARGET_KINDS.map((kind) => `internal-${kind}`);
  const external = [EXTERNAL_DOCUMENT_REFERENCE_TYPE, ...externalTypes].flatMap((type) => [
    type,
    ...REFERENCE_TARGET_KINDS.map((kind) => `${type}-${kind}`),
  ]);
  return [...internal, ...external];
}

function hasStringKeys(value: Fields, keys: readonly string[]): boolean {
  return keys.every((key) => isString(value[key]));
}

function isTargetBaseline<V>(value: V): value is V & ReferenceTargetBaseline {
  return (
    isFields(value) &&
    hasStringKeys(value, ['id', 'kind', 'numbering', 'title', 'label']) &&
    isBoolean(value.stable)
  );
}

/** A citation's recorded data, from its object or JSON text, or null when it is not one. */
export function readReferenceBaseline(value: string | Fields): ReferenceBaseline | null {
  if (!isString(value)) return baselineIn(value);
  try {
    const data: unknown = JSON.parse(value);
    return isFields(data) ? baselineIn(data) : null;
  } catch {
    return null;
  }
}

function baselineIn(record: Fields): ReferenceBaseline | null {
  const { version, documentId, numbering, title, revisionLabel, defaultLabel, target } = record;
  if (version !== 1 || !isString(documentId)) return null;
  if (!isString(numbering) || !isString(title)) return null;
  if (!isString(revisionLabel) || !isString(defaultLabel)) return null;
  const optionalText = ['revisionId', 'revisionRootId', 'bibliographyLabel'];
  if (optionalText.some((key) => record[key] !== undefined && !isString(record[key]))) return null;
  if (!isMissing(target) && !isTargetBaseline(target)) return null;
  const baseline: ReferenceBaseline = {
    ...record,
    version,
    documentId,
    numbering,
    title,
    revisionLabel,
    defaultLabel,
    revision: isFields(record.revision) ? normalizeStructuredRevision(record.revision) : null,
    target: isTargetBaseline(target) ? target : null,
  };
  return baseline;
}

/**
 * What a reference mark records of what it cites (its `referenceBaseline`), or null: a citation, or
 * an internal target.
 */
export function referenceBaselineOf(mark: { readonly attrs: Attrs }): ReferenceBaseline | null {
  const value: unknown = mark.attrs.referenceBaseline;
  return isString(value) || isFields(value) ? readReferenceBaseline(value) : null;
}

/** Why a reference format is not valid, or null when it is. */
export function referenceFormatError(value: string): string | null {
  if (value.length > MAX_FORMAT_LENGTH)
    return 'Reference formats must be at most 2,000 characters.';
  const rest = value.replaceAll(FORMAT_TOKEN_PATTERN, (match, key: string) =>
    FORMAT_TOKENS.has(key) ? '' : match,
  );
  return /\{\{|\}\}/.test(rest)
    ? 'Use only ref.numbering, ref.title, ref.revision, doc.numbering and doc.title tokens.'
    : null;
}

/** The format key of a reference type and the target it names. */
export function referenceFormatKey(
  refType: string,
  target?: ReferenceTargetBaseline | null,
): string {
  return refType.startsWith('internal-') || !target ? refType : `${refType}-${target.kind}`;
}

/**
 * The format key a saved reference renders under, from its mark's attributes: its type, refined by
 * its target's kind, or its type alone when the refined key is not known; null when neither is.
 */
export function referenceFormatKeyForMark(attrs: Attrs, keys: ReadonlySet<string>): string | null {
  const refType: unknown = attrs.refType;
  const type = isString(refType) && refType ? refType : 'internal-heading';
  const target = type.startsWith('internal-') ? null : referenceBaselineOf({ attrs })?.target;
  const key = referenceFormatKey(type, target);
  if (keys.has(key)) return key;
  return keys.has(type) ? type : null;
}

/** What `formatReference` formats. */
export interface FormatReferenceInput {
  refType: string;
  baseline: ReferenceBaseline;
  /** Whether the text shows the cited revision. */
  includeRevision?: boolean | undefined;
  /** The template's format for each format key. */
  formats?: Readonly<Record<string, string>> | null | undefined;
  /** The text when no valid format applies. Defaults to the citation's default label. */
  fallback?: string | undefined;
  /** Whether the reference cites the whole document rather than its target. */
  wholeDocument?: boolean | undefined;
}

/** A reference's text from its template format. It is text, never markup. */
export function formatReference(input: FormatReferenceInput): string {
  const { baseline } = input;
  const target = input.wholeDocument ? null : baseline.target;
  const key = referenceFormatKey(input.refType, target);
  const format =
    input.formats && Object.hasOwn(input.formats, key) ? input.formats[key] : undefined;
  const fallback = input.fallback ?? baseline.defaultLabel;
  if (!isString(format) || !format.trim() || referenceFormatError(format)) return fallback;
  const values = new Map<string, string>([
    ['ref.numbering', target?.numbering ?? baseline.numbering],
    ['ref.title', target?.title ?? baseline.title],
    ['ref.revision', input.includeRevision ? baseline.revisionLabel : ''],
    ['doc.numbering', baseline.numbering],
    ['doc.title', baseline.title],
  ]);
  const text = format.replaceAll(FORMAT_TOKEN_PATTERN, (_, key: string) => values.get(key) ?? '');
  return text.trim() || fallback;
}

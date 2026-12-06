// What a document stores beside its content that its pages are laid out with: the language its
// text is broken into lines in, the direction it runs in, and the text of each variable it shows other than a page's number
// and the page count, as last refreshed (DOCE-FORMAT-1.7). Both are the top node's attributes, so
// they are saved, shared and versioned with the document; a value changes only by an edit.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { isString } from '../utils/value-guards.js';

/** The text of each variable a document shows, by its key, such as `document.name`. */
export type DocumentValues = Readonly<Record<string, string>>;

/** The language a document is laid out in when neither it nor its template names one. */
export const FALLBACK_LANGUAGE = 'en';

/** The variables whose value comes from the layout: a page's number and the page count. */
export const LAYOUT_VARIABLES: ReadonlySet<string> = new Set(['page.current', 'page.total']);

const NO_VALUES: DocumentValues = Object.freeze({});

/** Whether a value is a record of variable texts. */
export function isDocumentValues(value: unknown): value is DocumentValues {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).every((text) => isString(text));
}

/** A language tag in its canonical form, such as `en-GB`; null for none or one that is not a tag. */
export function canonicalLanguage(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    return Intl.getCanonicalLocales(value.trim())[0] ?? null;
  } catch {
    return null;
  }
}

/** A text direction: left to right or right to left. */
export type TextDirection = 'ltr' | 'rtl';

/** Whether a value is a text direction. */
export const isTextDirection = (value: unknown): value is TextDirection =>
  value === 'ltr' || value === 'rtl';

/** A document's own direction, null when it sets none. */
export function ownDirection(doc: ProseMirrorNode): TextDirection | null {
  const value: unknown = doc.attrs.direction;
  return isTextDirection(value) ? value : null;
}

/**
 * The direction a document's text runs in, one for the whole document (Charles, 2026-11-29): its
 * own, else its template's, else left to right. Text of the other direction runs in it only within
 * its own line (DOCE-PAGINATION-9.12).
 */
export function getDocumentDirection(
  doc: ProseMirrorNode | null | undefined,
  template?: { readonly direction?: string | null | undefined } | null,
): TextDirection {
  const own = doc ? ownDirection(doc) : null;
  if (own) return own;
  return isTextDirection(template?.direction) ? template.direction : 'ltr';
}

/** A document's own language, null when it names none. */
export function ownLanguage(doc: ProseMirrorNode): string | null {
  const language: unknown = doc.attrs.language;
  return isString(language) ? canonicalLanguage(language) : null;
}

/**
 * The language a document's pages are laid out in: its own, else its template's, else `en`; never
 * the host page's, so every host breaks its lines alike.
 */
export function getDocumentLanguage(
  doc: ProseMirrorNode | null | undefined,
  template?: { readonly language?: string | null | undefined } | null,
): string {
  return (
    (doc ? ownLanguage(doc) : null) ?? canonicalLanguage(template?.language) ?? FALLBACK_LANGUAGE
  );
}

/** The variable texts a document stores. */
export function storedValues(doc: ProseMirrorNode): DocumentValues {
  const values: unknown = doc.attrs.values;
  return isDocumentValues(values) ? values : NO_VALUES;
}

/** The text a document stores for a variable; empty for none. */
export function storedValue(doc: ProseMirrorNode, key: string): string {
  const values = storedValues(doc);
  return Object.hasOwn(values, key) ? (values[key] ?? '') : '';
}

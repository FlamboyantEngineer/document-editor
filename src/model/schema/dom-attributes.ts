import type { Mark, Node } from 'prosemirror-model';
import { isBoolean, isNumber, isString } from '../../utils/value-guards.js';
// The DOM attribute names document nodes and marks share, and the helpers that read and write
// them. Server-safe: these helpers read only the elements they are given.

/** The attributes a rendered element writes, as ProseMirror's array output takes them. */
export type DomAttributes = Record<string, string>;

export const DATA_ID_ATTR = 'data-id';
export const DATA_CONTRIBUTOR_ATTR = 'data-au';
export const DATA_AI_SESSION_ATTR = 'data-ai';
/**
 * The session generated text records when the agent that wrote it names none, so the text still
 * reads as generated: whoever it is credited to, a contributor that names a session is an agent's.
 */
export const EMPTY_AI_SESSION = '00000000000';
export const SPLIT_PART_INDEX_ATTR = 'data-split-part-index';
export const ORPHANED_LIST_CONTINUATION_ATTR = 'data-orphaned-list-continuation';
export const CONTINUATION_PLACEHOLDER_ATTR = 'data-continuation-placeholder';
export const SUGGESTION_SPLIT_KIND_ATTR = 'data-suggestion-split-kind';
export const SUGGESTION_SPLIT_ID_ATTR = 'data-suggestion-split-id';
export const SUGGESTION_FORMAT_ATTR = 'data-suggestion-format';
/** A suggested paragraph break before a text block, as JSON (`SuggestedBreak`). */
export const SUGGESTION_BREAK_ATTR = 'data-suggestion-break';
/** Whether that break is added (`insert`) or taken away (`delete`): a hook, never read back. */
export const SUGGESTION_BREAK_CHANGE_ATTR = 'data-suggestion-break-change';
export const FORMAT_CHANGE_ATTR = 'data-format-change';
/** The mark types a format change changes, as JSON. */
export const FORMAT_CHANGED_ATTR = 'data-format-changed';
/** The ids of the format changes a format change was recorded over, as JSON. */
export const FORMAT_OVER_ATTR = 'data-format-over';
export const PARAGRAPH_LEVEL_ATTR = 'data-paragraph-level';
export const CODE_BLOCK_CONTINUED_ATTR = 'data-code-block-continued';
export const CODE_LINE_START_ATTR = 'data-code-line-start';
/** On a later part of split code whose first line goes on with the line the part before ends. */
export const CODE_LINE_CONTINUED_ATTR = 'data-code-line-continued';
export const CODE_CAPTION_TEXT_ATTR = 'data-code-caption-text';
export const TABLE_CAPTION_TEXT_ATTR = 'data-caption-text';
export const TABLE_BORDER_1PX_CLASS = 'table-border-1px';
export const TABLE_BORDER_NONE_CLASS = 'table-border-none';
/** Lines between rows, and above and below the table, but none between columns or at its sides. */
export const TABLE_BORDER_HORIZONTAL_CLASS = 'table-border-horizontal';
export const TABLE_BORDER_CLASSES: ReadonlySet<string> = new Set([
  TABLE_BORDER_1PX_CLASS,
  TABLE_BORDER_NONE_CLASS,
  TABLE_BORDER_HORIZONTAL_CLASS,
]);

// The schemes a link may name. Any other, such as `javascript:`, could run script in the page
// that shows the document when a reader follows the link.
const LINK_SCHEMES: ReadonlySet<string> = new Set(['http', 'https', 'mailto', 'tel']);

/**
 * The address a link may hold, or null: a web, mail or telephone address, a fragment or a relative
 * address. Control characters are removed first, since a browser ignores them when it reads the
 * scheme, so they cannot hide one.
 */
export function safeHref(value: string | null | undefined): string | null {
  if (!isString(value)) return null;
  const address = value.replaceAll(/\p{Cc}/gu, '').trim();
  const scheme = /^([a-z][\d+.a-z-]*):/i.exec(address)?.[1];
  if (scheme && !LINK_SCHEMES.has(scheme.toLowerCase())) return null;
  return address || null;
}

/** Who wrote an element, from its contributor attribute. */
export function readContributorAuthorAttr(dom: Element): string | null {
  return dom.getAttribute(DATA_CONTRIBUTOR_ATTR) || null;
}

/** Writes who wrote a node or mark and the assistant session that did, when its attributes say. */
export function appendContributorAttrs(
  attrs: DomAttributes,
  { attrs: { dataAuthor, dataAiSession } }: Node | Mark,
): DomAttributes {
  const authorId: unknown = dataAuthor;
  const aiSessionId: unknown = dataAiSession;
  if (isString(authorId) && authorId) attrs[DATA_CONTRIBUTOR_ATTR] = authorId;
  if (isString(aiSessionId) && aiSessionId) attrs[DATA_AI_SESSION_ATTR] = aiSessionId;
  return attrs;
}

/** Whether a page region is editable: true, false, or null when it does not say. */
export function parsePageRegionEditable(dom: Element): boolean | null {
  const explicit =
    dom.getAttribute('data-page-region-editable') || dom.getAttribute('contenteditable');
  if (explicit === 'true') return true;
  if (explicit === 'false') return false;
  return null;
}

/** Writes whether a page region node is editable, when it says. */
export function appendPageRegionEditableAttrs(attrs: DomAttributes, node: Node): DomAttributes {
  const editable: unknown = node.attrs.editable;
  if (isBoolean(editable)) {
    attrs['data-page-region-editable'] = String(editable);
    attrs.contenteditable = String(editable);
  }
  return attrs;
}

/** A positive pixel size rounded to thousandths, or the fallback. */
export function parseTemplateAssetImageNumber(
  value: unknown,
  fallback: string | number = '',
): string | number {
  const numeric = Number.parseFloat(String(value || '').replace(/px$/i, ''));
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.round(numeric * 1000) / 1000;
}

/**
 * An image's width or height in pixels: a required attribute, with no default, that only a
 * positive number holds (DOCE-SCHEMA-3.14).
 */
export const REQUIRED_SIZE = {
  validate(value: unknown): void {
    if (!isNumber(value) || !Number.isFinite(value) || value <= 0) {
      throw new RangeError('it must be a positive number of pixels');
    }
  },
} as const;

/** A template image's alignment: `center`, `right` or `left`. */
export function parseTemplateAssetImageAlignment(value: unknown): 'left' | 'center' | 'right' {
  const normalized = String(value || '')
    .trim()
    .toLowerCase();
  return normalized === 'center' || normalized === 'right' ? normalized : 'left';
}

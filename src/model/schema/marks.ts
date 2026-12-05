// The document's marks: links and inline code that record who wrote them, the contributor mark,
// inline formatting, comment highlights, suggested insertions and deletions, and references.

import type {
  RichTextExtension,
  RichTextExtensionMark,
} from '@flamboyantengineer/ui-components/rich-text-editor/kit';
import type { Mark, MarkSpec } from 'prosemirror-model';
import { marks as basicMarks } from 'prosemirror-schema-basic';
import { isString } from '../../utils/value-guards.js';
import {
  appendContributorAttrs,
  DATA_AI_SESSION_ATTR,
  DATA_CONTRIBUTOR_ATTR,
  DATA_ID_ATTR,
  type DomAttributes,
  FORMAT_CHANGE_ATTR,
  FORMAT_CHANGED_ATTR,
  FORMAT_OVER_ATTR,
  readContributorAuthorAttr,
  safeHref,
} from './dom-attributes.js';
import { DOCUMENT_MARK_ORDER } from './node-order.js';
import { createReferenceMark } from './reference-mark.js';
import {
  type DocumentSchemaOptions,
  readTooltip,
  type ResolvedSchemaOptions,
  resolveSchemaOptions,
} from './schema-options.js';

const authorAttrs = {
  dataId: { default: null },
  dataAuthor: { default: null },
  dataAiSession: { default: null },
};

function readAuthorAttrs(dom: HTMLElement) {
  return {
    dataId: dom.getAttribute(DATA_ID_ATTR) || null,
    dataAuthor: readContributorAuthorAttr(dom),
    dataAiSession: dom.getAttribute(DATA_AI_SESSION_ATTR) || null,
  };
}

function writeAuthorAttrs(mark: Mark, attrs: DomAttributes): DomAttributes {
  if (mark.attrs.dataId) attrs[DATA_ID_ATTR] = String(mark.attrs.dataId);
  return appendContributorAttrs(attrs, mark);
}

function link(options: ResolvedSchemaOptions): MarkSpec {
  return {
    ...basicMarks.link,
    attrs: { ...basicMarks.link.attrs, target: { default: null }, ...authorAttrs },
    parseDOM: [
      {
        tag: 'a[href]',
        getAttrs(dom: HTMLElement) {
          const href = safeHref(dom.getAttribute('href'));
          // An anchor whose address a link may not hold reads as its text alone.
          if (href === null) return false;
          return {
            href,
            target: dom.getAttribute('target') === '_blank' ? '_blank' : null,
            title: readTooltip(dom, options),
            ...readAuthorAttrs(dom),
          };
        },
      },
    ],
    toDOM(mark: Mark) {
      // A link stored or synced with another address stays a link, but leads nowhere.
      const stored: unknown = mark.attrs.href;
      const href = safeHref(isString(stored) ? stored : null);
      const attrs: DomAttributes = href === null ? {} : { href };
      if (mark.attrs.target === '_blank') {
        attrs.target = '_blank';
        attrs.rel = 'noopener noreferrer';
      }
      if (mark.attrs.title) attrs[options.tooltipAttribute] = String(mark.attrs.title);
      return ['a', writeAuthorAttrs(mark, attrs), 0];
    },
  };
}

const code: MarkSpec = {
  ...basicMarks.code,
  attrs: { ...basicMarks.code.attrs, ...authorAttrs },
  parseDOM: ['span[data-inline-type="code"]', 'code'].map((tag) => ({
    tag,
    preserveWhitespace: 'full' as const,
    getAttrs: readAuthorAttrs,
  })),
  toDOM: (mark: Mark) => ['code', writeAuthorAttrs(mark, {}), 0],
};

const contributor: MarkSpec = {
  attrs: { dataAuthor: { default: null }, dataAiSession: { default: null } },
  inclusive: true,
  excludes: 'contributor',
  parseDOM: [
    {
      tag: 'span[data-au]',
      getAttrs: (dom: HTMLElement) => ({
        dataAuthor: readContributorAuthorAttr(dom),
        dataAiSession: dom.getAttribute(DATA_AI_SESSION_ATTR) || null,
      }),
    },
  ],
  toDOM: (mark: Mark) => ['span', appendContributorAttrs({}, mark), 0],
};

const strike: MarkSpec = {
  parseDOM: [
    { tag: 's' },
    {
      tag: 'del',
      // A suggested deletion is a `del` with an id; it parses as the deletion mark.
      getAttrs: (dom: HTMLElement) =>
        dom.hasAttribute('data-comment-id') || dom.hasAttribute('data-id') ? false : null,
    },
    {
      style: 'text-decoration',
      getAttrs: (value: string) => value.includes('line-through') && null,
    },
  ],
  toDOM: () => ['s', 0],
};

const underline: MarkSpec = {
  parseDOM: [
    { tag: 'u' },
    { style: 'text-decoration', getAttrs: (value: string) => value.includes('underline') && null },
  ],
  toDOM: () => ['u', 0],
};

function plainMark(tag: string): MarkSpec {
  return { parseDOM: [{ tag }], toDOM: () => [tag, 0] };
}

const commentHighlight: MarkSpec = {
  attrs: {
    dataId: { default: null },
    commentId: { default: null },
    commentState: { default: 'open' },
  },
  inclusive: false,
  excludes: '',
  parseDOM: [
    {
      tag: 'mark',
      getAttrs: (dom: HTMLElement) => {
        const commentId = dom.getAttribute('data-comment-id');
        if (!commentId) return false;
        const commentState = dom.getAttribute('data-comment-state') || 'open';
        return { dataId: dom.getAttribute('data-id') || null, commentId, commentState };
      },
    },
  ],
  toDOM(mark: Mark) {
    const attrs: DomAttributes = {};
    if (mark.attrs.dataId) attrs['data-id'] = String(mark.attrs.dataId);
    if (mark.attrs.commentId) attrs['data-comment-id'] = String(mark.attrs.commentId);
    if (mark.attrs.commentState) attrs['data-comment-state'] = String(mark.attrs.commentState);
    return ['mark', attrs, 0];
  },
};

/** A suggested insertion or deletion, which only an element with an id or comment id is. */
function suggestionMark(tag: 'ins' | 'del'): MarkSpec {
  return {
    // A suggestion ends at its text: what a writer types right after it is no part of it.
    inclusive: false,
    excludes: '',
    attrs: {
      dataId: { default: null },
      dataAuthor: { default: null },
      commentId: { default: null },
    },
    parseDOM: [
      {
        tag,
        getAttrs: (dom: HTMLElement) => {
          const dataId = dom.getAttribute('data-id');
          const commentId = dom.getAttribute('data-comment-id');
          if (!commentId && !dataId) return false;
          return {
            dataId: dataId || null,
            dataAuthor: dom.getAttribute(DATA_CONTRIBUTOR_ATTR) || null,
            commentId: commentId || null,
          };
        },
      },
    ],
    toDOM(mark: Mark) {
      const attrs: DomAttributes = {};
      if (mark.attrs.dataId) attrs['data-id'] = String(mark.attrs.dataId);
      if (mark.attrs.dataAuthor) attrs[DATA_CONTRIBUTOR_ATTR] = String(mark.attrs.dataAuthor);
      if (mark.attrs.commentId) attrs['data-comment-id'] = String(mark.attrs.commentId);
      return [tag, attrs, 0];
    },
  };
}

// A JSON list from a DOM attribute; `fallback` when it holds none.
function readList<T>(value: string | null, fallback: T): unknown[] | T {
  try {
    const parsed: unknown = value ? JSON.parse(value) : fallback;
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

/**
 * A suggested formatting change, which records the formatting it replaced (`before`) and the mark
 * types it changes (`changed`). Each writer's change of a run is a mark of its own, so one run can
 * carry several, beside each other or one over others it names (`over`) (DOCE-SUGGESTIONS-4.6).
 */
const formatChange: MarkSpec = {
  excludes: '',
  attrs: {
    dataId: { default: null },
    dataAuthor: { default: null },
    commentId: { default: null },
    before: { default: [] },
    changed: { default: null },
    over: { default: null },
  },
  parseDOM: [
    {
      tag: `span[${FORMAT_CHANGE_ATTR}]`,
      priority: 60,
      getAttrs: (dom: HTMLElement) => ({
        dataId: dom.getAttribute(DATA_ID_ATTR) || null,
        dataAuthor: readContributorAuthorAttr(dom),
        commentId: dom.getAttribute('data-comment-id') || null,
        before: readList(dom.getAttribute(FORMAT_CHANGE_ATTR), []),
        changed: readList(dom.getAttribute(FORMAT_CHANGED_ATTR), null),
        over: readList(dom.getAttribute(FORMAT_OVER_ATTR), null),
      }),
    },
  ],
  toDOM(mark: Mark) {
    const attrs: DomAttributes = { [FORMAT_CHANGE_ATTR]: JSON.stringify(mark.attrs.before) };
    if (mark.attrs.dataId) attrs[DATA_ID_ATTR] = String(mark.attrs.dataId);
    if (mark.attrs.dataAuthor) attrs[DATA_CONTRIBUTOR_ATTR] = String(mark.attrs.dataAuthor);
    if (mark.attrs.commentId) attrs['data-comment-id'] = String(mark.attrs.commentId);
    if (Array.isArray(mark.attrs.changed))
      attrs[FORMAT_CHANGED_ATTR] = JSON.stringify(mark.attrs.changed);
    if (Array.isArray(mark.attrs.over)) attrs[FORMAT_OVER_ATTR] = JSON.stringify(mark.attrs.over);
    return ['span', attrs, 0];
  },
};

function placed(name: keyof typeof DOCUMENT_MARK_ORDER, spec: MarkSpec): RichTextExtensionMark {
  return { name, spec, order: DOCUMENT_MARK_ORDER[name] };
}

/** Links, emphasis, strong, inline code, contributors, formatting, comments and suggestions. */
export function createMarksExtension(options?: DocumentSchemaOptions): RichTextExtension {
  const resolved = resolveSchemaOptions(options);
  return {
    name: 'marks',
    marks: [
      placed('link', link(resolved)),
      placed('em', basicMarks.em),
      placed('strong', basicMarks.strong),
      placed('code', code),
      placed('contributor', contributor),
      placed('strike', strike),
      placed('underline', underline),
      placed('superscript', plainMark('sup')),
      placed('subscript', plainMark('sub')),
      placed('comment_highlight', commentHighlight),
      placed('insertion', suggestionMark('ins')),
      placed('deletion', suggestionMark('del')),
      placed('format_change', formatChange),
      placed('reference', createReferenceMark(resolved)),
    ],
  };
}

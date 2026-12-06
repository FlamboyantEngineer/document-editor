// The stored document format: a JSON tree of the document's content. It holds sections, blocks and
// inline content only, never pages, split parts or rendered text, so a server reads it without the
// editor, and the editor's own structure can change without changing what is stored.
//
// Each node is `{ type, attrs?, content?, text?, marks? }`, as in ProseMirror's JSON, with the
// stored names below. An attribute at its default is left out.

import type { AttributeSpec, Node as ProseMirrorNode } from 'prosemirror-model';
import { type Fields, isString } from '../../utils/value-guards.js';
import type { Writable } from '../../utils/writable.js';
import type { IdentityAttribute } from '../schema/element-attributes.js';
import type { RegionSettings, TemplatePin } from './template-format.js';

/** The current document format version. */
export const DOCUMENT_FORMAT_VERSION = 1;

/** A stored mark. */
export interface StoredMark {
  type: string;
  attrs?: Writable<Fields>;
}

/** A stored node. */
export interface StoredNode {
  type: string;
  attrs?: Writable<Fields>;
  content?: StoredNode[];
  /** A text node's text. */
  text?: string;
  /** The node's marks: a text's, or those of another node, such as a mention suggested deleted. */
  marks?: StoredMark[];
}

/** A run of stored blocks or inline nodes. */
export type StoredContent = StoredNode[];

/** A section of a stored document. */
export interface StoredSection {
  /** The section's own id, kept as it is stored. */
  id?: string | null;
  /** The template section it is, by name; none for content outside the template's sections. */
  name?: string | null;
  /** False when a writer may not edit the section's content. */
  editable?: boolean | null;
  /** The section's own page header, over its template section's (`resolveSectionRegion`). */
  header?: RegionSettings | null;
  /** The section's own page footer, over its template section's. */
  footer?: RegionSettings | null;
  content: StoredContent;
}

/** A stored document. */
export interface DocumentFile {
  formatVersion: typeof DOCUMENT_FORMAT_VERSION;
  /** The template the document uses. */
  template?: TemplatePin | null;
  /** The language its text is laid out in, a language tag; its template's when none. */
  language?: string | null;
  /** The direction its text runs in, `ltr` or `rtl`; its template's when none, else `ltr`. */
  direction?: 'ltr' | 'rtl' | null;
  /**
   * The text each variable it shows had when last refreshed, by key; a page's number and the page
   * count are laid out, never stored (DOCE-FORMAT-1.7).
   */
  values?: Record<string, string> | null;
  sections: StoredSection[];
}

/** What a read does with stored content it cannot read: throw, drop it, or keep it as stored. */
export type DocumentReadPolicy = 'throw' | 'drop' | 'keep';

/** How a stored document is read. */
export interface DocumentReadOptions {
  /**
   * Stored content the schema does not know or its parent does not allow. `throw`, the default,
   * fails at the first; `drop` leaves it out; `keep` keeps each such node whole, written back
   * unchanged, and drops unknown marks and attributes. Both lenient policies list every problem.
   */
  unknown?: DocumentReadPolicy | undefined;
}

/** Stored content a lenient read could not read, where it was, and whether it was kept. */
export interface DocumentReadProblem {
  path: string;
  message: string;
  kept: boolean;
}

/** An editor document read from a stored one, with what it could not read. */
export interface DocumentRead {
  doc: ProseMirrorNode;
  problems: DocumentReadProblem[];
}

/** How a schema type is stored: its stored name and its attributes' stored names. */
export interface StoredTypeMapping {
  type: string;
  /** Each schema attribute's stored name, or null when it is not stored. */
  attrs?: Readonly<Record<string, string | null>>;
}

// Every element's identity, authorship and review markers; split parts are layout, not content.
const ELEMENT_ATTRS: Readonly<Record<string, string | null>> = Object.freeze({
  dataId: 'id',
  dataAuthor: 'author',
  dataAiSession: 'aiSession',
  splitPartIndex: null,
  orphanedListContinuation: null,
  continuationPlaceholder: null,
  suggestionSplitKind: 'suggestionKind',
  suggestionSplitId: 'suggestionId',
  suggestionFormat: 'suggestionFormat',
  suggestionBreak: 'suggestionBreak',
});

const CELL_ATTRS = {
  colspan: 'colspan',
  rowspan: 'rowspan',
  colwidth: 'colwidth',
  textAlign: 'align',
  verticalAlign: 'verticalAlign',
  rowHeight: 'rowHeight',
  textColor: 'color',
  backgroundColor: 'background',
  // A shared document's and an editor's own, given again when a document is read.
  column: null,
};

/** The stored name and attributes of each built-in node type that is stored as a node. */
export const STORED_NODE_TYPES: Readonly<Record<string, StoredTypeMapping>> = Object.freeze({
  paragraph: { type: 'paragraph', attrs: { className: 'style', paragraphLevel: 'level' } },
  heading: {
    type: 'heading',
    attrs: { level: 'level', docTitle: 'title', numbered: 'numbered', className: 'style' },
  },
  blockquote: { type: 'blockquote' },
  page_break: { type: 'pageBreak' },
  horizontal_rule: { type: 'rule' },
  hard_break: { type: 'lineBreak' },
  text: { type: 'text' },
  bullet_list: { type: 'bulletList' },
  ordered_list: { type: 'orderedList', attrs: { order: 'start' } },
  list_item: { type: 'listItem', attrs: { checked: 'checked' } },
  code_block: {
    type: 'codeBlock',
    attrs: {
      language: 'language',
      captionEnabled: 'captionEnabled',
      codeBlockContinued: null,
      codeLineContinued: null,
      codeLineStart: null,
      codeGutterDigits: null,
    },
  },
  linked_code_block: {
    type: 'linkedCode',
    attrs: {
      url: 'url',
      language: 'language',
      code: 'code',
      startLine: 'startLine',
      codeBlockContinued: null,
      codeLineContinued: null,
      codeGutterDigits: null,
    },
  },
  figure: {
    type: 'figure',
    attrs: {
      figureType: 'kind',
      objectLayout: 'layout',
      src: 'src',
      fileAssetId: 'assetId',
      snapshotId: 'assetRevision',
      alt: 'alt',
      captionEnabled: 'captionEnabled',
      width: 'width',
      height: 'height',
    },
  },
  image: {
    type: 'image',
    attrs: {
      src: 'src',
      alt: 'alt',
      title: 'title',
      templateAssetImage: null,
      templateFileId: 'assetId',
      templateSnapshotId: 'assetRevision',
      templateImageName: 'name',
      templateImageMimeType: 'mediaType',
      templateImageWidth: 'width',
      templateImageHeight: 'height',
      templateImageNaturalWidth: 'naturalWidth',
      templateImageNaturalHeight: 'naturalHeight',
      templateImageConstrain: 'constrain',
      templateImageAlignment: 'alignment',
      imageStyle: 'style',
    },
  },
  table: {
    type: 'table',
    attrs: {
      tableBorderClass: 'border',
      objectLayout: 'layout',
      captionEnabled: 'captionEnabled',
      projectedColumnWidths: null,
      projectedHeaderRows: null,
      columns: null,
    },
  },
  // A figure's or a table's caption, its first child in the stored format; a table's caption and
  // the table are held by a `table_figure` in the editor, which is not stored.
  figure_caption: { type: 'caption' },
  // A later part's caption shows its text only on the pages; joined, the table has no such part.
  table_caption: { type: 'caption', attrs: { continuedText: null } },
  // A code block's caption and the code are held by a `code_figure`, which is not stored.
  code_caption: { type: 'caption', attrs: { continuedText: null } },
  table_row: { type: 'tableRow' },
  table_cell: { type: 'tableCell', attrs: CELL_ATTRS },
  table_header: { type: 'tableHeader', attrs: CELL_ATTRS },
  toc_block: {
    type: 'contents',
    attrs: {
      tocType: 'kind',
      minLevel: 'depth',
      refFilter: 'referenceFilter',
      entryStart: null,
      entryEnd: null,
      showTitle: null,
    },
  },
  layout_section: { type: 'columns', attrs: { preset: 'preset' } },
  layout_column: { type: 'column' },
  script_block: {
    type: 'script',
    attrs: {
      script: 'source',
      refreshPolicy: 'refresh',
      renderedAt: 'renderedAt',
      provenance: 'provenance',
      signatures: 'signatures',
    },
  },
  dynamic_template: {
    type: 'templateBlock',
    attrs: { templateHtml: 'source', trackedKeys: 'keys' },
  },
  template_variable: { type: 'variable', attrs: { variableKey: 'key' } },
  mention: { type: 'mention', attrs: { userId: 'person', label: 'label' } },
  signature: {
    type: 'signature',
    attrs: {
      userId: 'person',
      displayName: 'label',
      vector: 'vector',
      signatureRevisionId: 'revision',
    },
  },
  footnote_reference: {
    type: 'footnote',
    attrs: { footnoteId: 'id', dataId: 'elementId' },
  },
  math_inline: { type: 'math' },
  math_display: { type: 'mathBlock' },
  abbreviation_reference: {
    type: 'abbreviation',
    attrs: { entryId: 'entry', display: 'display', abbr: 'abbreviation', expansion: 'expansion' },
  },
});

/** The stored name and attributes of each built-in mark type. */
export const STORED_MARK_TYPES: Readonly<Record<string, StoredTypeMapping>> = Object.freeze({
  strong: { type: 'bold' },
  em: { type: 'italic' },
  underline: { type: 'underline' },
  strike: { type: 'strike' },
  superscript: { type: 'superscript' },
  subscript: { type: 'subscript' },
  code: { type: 'code' },
  link: { type: 'link', attrs: { href: 'href', title: 'title', target: 'target' } },
  contributor: { type: 'contributor' },
  comment_highlight: { type: 'comment', attrs: { commentId: 'thread', commentState: 'state' } },
  insertion: { type: 'insertion', attrs: { commentId: 'thread' } },
  deletion: { type: 'deletion', attrs: { commentId: 'thread' } },
  format_change: { type: 'formatChange', attrs: { commentId: 'thread', before: 'before' } },
  reference: {
    type: 'reference',
    attrs: {
      refType: 'referenceType',
      targetId: 'target',
      subTarget: 'subTarget',
      includeRevision: 'includeRevision',
      broken: 'broken',
      referenceBaseline: 'baseline',
      libraryRevisionId: 'targetRevision',
      libraryLabel: 'targetLabel',
      docPublisher: 'publisher',
      docNumber: 'number',
      docRevision: 'revision',
      docTitle: 'title',
      docAuthors: 'authors',
      docPages: 'pages',
    },
  },
});

/** What a type's spec says about its stored attributes: its attributes and identity attributes. */
export interface StoredTypeSpec {
  readonly attrs?: Readonly<Record<string, AttributeSpec>> | undefined;
  readonly identityAttributes?: readonly IdentityAttribute[] | undefined;
}

/**
 * A stored attribute name: the type's own, else an element attribute's, else a host identity
 * attribute's stored name (DOCE-SCHEMA-2.3), else the schema name.
 */
export function storedAttrName(
  mapping: StoredTypeMapping | undefined,
  name: string,
  spec: StoredTypeSpec = {},
): string | null {
  if (mapping?.attrs && Object.hasOwn(mapping.attrs, name)) return mapping.attrs[name] ?? null;
  if (Object.hasOwn(ELEMENT_ATTRS, name)) return ELEMENT_ATTRS[name] ?? null;
  return spec.identityAttributes?.find((attribute) => attribute.name === name)?.stored ?? name;
}

/** The schema attribute a stored attribute names; null when the type stores no such attribute. */
export function schemaAttrName(
  mapping: StoredTypeMapping | undefined,
  stored: string,
  spec: StoredTypeSpec,
): string | null {
  const names = Object.keys(spec.attrs ?? {});
  return names.find((name) => storedAttrName(mapping, name, spec) === stored) ?? null;
}

/** The LaTeX source of stored math, inline or a block, which the format keeps in `source`. */
export function storedMathSource(node: StoredNode): string {
  const source = node.attrs?.source;
  return isString(source) ? source : '';
}

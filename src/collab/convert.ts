// A shared room's document and the stored document it holds, converted without the editor or a
// DOM, for room seeds and server reads (DOCE-COLLAB-6.2). The room's layout is in
// docs/collaboration.md: the canonical state in `content`, the stored format version and template
// pin in `meta`, the threads in `comments`.

import { applyUpdate, Doc, encodeStateAsUpdate, type Type } from '@y/y';
import { Fragment, type Node as ProseMirrorNode, type Schema } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { withElementIds } from '../engine/element-ids.js';
import { cloneJson } from '../model/clone-json.js';
import {
  DOCUMENT_FORMAT_VERSION,
  type DocumentFile,
  type DocumentReadOptions,
} from '../model/format/document-format.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import {
  type DocumentWriteOptions,
  writeDocumentFile,
} from '../model/format/document-format-write.js';
import type { TemplateFile, TemplatePin } from '../model/format/template-format.js';
import {
  isAttributedBlockSuggestion,
  isAttributedSuggestionMark,
} from '../model/suggestion-identity.js';
import { setPageRegions } from '../model/templates/page-regions.js';
import { stableKey } from '../utils/stable-key.js';
import { isFields, isString } from '../utils/value-guards.js';
import { readContent, writeContent } from './delta.js';
import { diffNodes } from './diff.js';
import { applyDocumentChange } from './flow-settle.js';
import { guardedShapeFault } from './guard-shape.js';
import { resolveRoomScope, type RoomScope } from './room-scope.js';
import { tablesOf } from './table-diff.js';

/** The room's type for the comment and suggestion threads, one attribute per thread id. */
export const COMMENTS_TYPE = 'comments';

/** The room's type for the document's settings outside its content. */
export const META_TYPE = 'meta';

const FORMAT_VERSION_KEY = 'formatVersion';
const TEMPLATE_KEY = 'template';

/** How a stored document goes into a room. */
export interface RoomWriteOptions {
  /** Shared handles for an embedded document field. */
  scope?: RoomScope | undefined;
  schema: Schema;
  /** What the read does with stored content the schema cannot hold; `throw` by default. */
  unknown?: DocumentReadOptions['unknown'];
  /** Makes the id of an element that has none; random by default, as the editor's. */
  newId?: (() => string) | undefined;
  /**
   * The template the written document's pin names. Given, each page header and footer the room
   * does not already keep comes from it, read-only, as a writer's editor shows it, so no writer's
   * editor has a region to set, which a writer who may only comment or suggest may not do
   * (DOCE-COLLAB-6.2); without it, such a section's regions are as the stored document reads them,
   * editable, until an editor of a writer who edits directly sets them. A template whose id is not
   * the pin's is not used; a template file carries no revision, so the host passes the pinned
   * revision.
   */
  pageTemplate?: TemplateFile | undefined;
}

/** How a stored document's changes go into a room that holds one. */
export interface RoomUpdateOptions extends RoomWriteOptions {
  /** The Yjs transaction's origin, such as the host's own server origin; `null` by default. */
  origin?: unknown;
}

/** How a room's document is read back as a stored one. */
export interface RoomReadOptions {
  /** Shared handles for an embedded document field. */
  scope?: RoomScope | undefined;
  schema: Schema;
  /** How split blocks are joined; a host adds rules for its own splittable types. */
  fragmentRules?: DocumentWriteOptions['fragmentRules'];
}

const REGIONS = new Set(['page_header', 'page_footer']);

// The document with the page headers and footers the room holds kept where they still apply: the
// same template, the same sections in the same order, each with its name and its own header and
// footer settings unchanged. The writers' editors set those regions from the template, with
// attributes such as `editable` that the stored format does not keep, and take a write that is not
// theirs as a remote change, setting no region again. Without them, a server write would leave
// every writer's headers and footers as a stored document reads them, editable.
function withHeldRegions(
  node: ProseMirrorNode,
  held: ProseMirrorNode,
  samePin: boolean,
): ProseMirrorNode {
  // What a section's regions show comes from its name, its own settings and the template; a write
  // that adds, takes out or moves sections, or changes the template, keeps none.
  const keeps = (section: ProseMirrorNode, index: number) => {
    const before = held.child(index);
    return (
      before.type === section.type &&
      before.attrs.sectionName === section.attrs.sectionName &&
      stableKey(before.attrs.pageHeader) === stableKey(section.attrs.pageHeader) &&
      stableKey(before.attrs.pageFooter) === stableKey(section.attrs.pageFooter)
    );
  };
  if (!samePin || node.childCount !== held.childCount) return node;
  const sections: ProseMirrorNode[] = [];
  node.forEach((section, _offset, index) => {
    const before = held.child(index);
    if (!keeps(section, index)) {
      sections.push(section);
      return;
    }
    const pages: ProseMirrorNode[] = [];
    section.forEach((page, _at, pageIndex) => {
      const old = pageIndex < before.childCount ? before.child(pageIndex) : null;
      const regions: ProseMirrorNode[] = [];
      page.forEach((region, _place, regionIndex) => {
        const kept = old && regionIndex < old.childCount ? old.child(regionIndex) : null;
        regions.push(REGIONS.has(region.type.name) && kept?.type === region.type ? kept : region);
      });
      pages.push(page.copy(Fragment.from(regions)));
    });
    // The settings describe the same regions. Keep the room's copy so a change elsewhere never
    // rewrites an equivalent setting whose keys were sent in another order.
    const pageHeader: unknown = before.attrs.pageHeader;
    const pageFooter: unknown = before.attrs.pageFooter;
    sections.push(
      section.type.create({ ...section.attrs, pageHeader, pageFooter }, pages, section.marks),
    );
  });
  return node.copy(Fragment.from(sections));
}

// The document with each page's header and footer as a writer's editor shows them, read-only.
function withTemplateRegions(
  node: ProseMirrorNode,
  template: TemplateFile | undefined,
  pin: TemplatePin | null,
) {
  if (!template || (pin && pin.id !== template.id)) return node;
  return setPageRegions(EditorState.create({ doc: node }).tr, template).doc;
}

// Whether a room's meta holds a template pin as a stored document writes one.
const isTemplatePin = (value: unknown): value is TemplatePin =>
  isFields(value) &&
  isString(value.id) &&
  (value.revision === undefined || value.revision === null || isString(value.revision));

// Refuses a room of another format version than the library reads and writes.
function checkFormatVersion(meta: Type): void {
  const version: unknown = meta.getAttr(FORMAT_VERSION_KEY);
  if (version !== undefined && version !== DOCUMENT_FORMAT_VERSION) {
    throw new Error(
      `The room holds format version ${String(version)}, not ${String(DOCUMENT_FORMAT_VERSION)}.`,
    );
  }
}

// A room holds only suggestions that name their writer and have an id, as its write guard requires
// of every change (DOCE-COLLAB-7.2): a document read leniently that keeps one is refused here, by
// name, before anything is written (DOCE-COLLAB-6.2).
function checkSuggestions(node: ProseMirrorNode): void {
  node.descendants((child) => {
    const mark = child.marks.find((each) => !isAttributedSuggestionMark(each));
    const block = !isAttributedBlockSuggestion(child.attrs);
    if (!mark && !block) return true;
    const thread: unknown = mark ? (mark.attrs.commentId ?? mark.attrs.dataId) : child.attrs.dataId;
    const where = isString(thread) ? ` (${thread})` : '';
    const what = mark ? `A ${mark.type.name} suggestion` : `A ${child.type.name} suggested whole`;
    throw new Error(`${what}${where} names no author or id, which a room cannot hold.`);
  });
}

/**
 * Writes a stored document into a Yjs document that holds none yet, in one transaction: its
 * content into `content` and its format version and template pin into `meta`. An element without
 * its own valid id gets one here, as the editor would give it.
 */
export function writeRoomDocument(doc: Doc, file: DocumentFile, options: RoomWriteOptions): void {
  const { content, meta } = resolveRoomScope(doc, options.scope);
  if (content.length > 0) throw new Error('The room already holds a document.');
  const read = readDocumentFile(file, options.schema, { unknown: options.unknown });
  checkSuggestions(read.doc);
  // The ids the editor would give its elements on the first change: a room seeded without them
  // would have every writer send them, each with ids of their own.
  const node = withElementIds(read.doc, { newId: options.newId });
  const template = cloneJson(file.template ?? null);
  doc.transact(() => {
    writeContent(content, withTemplateRegions(node, options.pageTemplate, template));
    meta.setAttr(FORMAT_VERSION_KEY, DOCUMENT_FORMAT_VERSION);
    meta.setAttr(TEMPLATE_KEY, template);
  });
}

/**
 * Writes a stored document into a Yjs document that may hold one already, as one transaction under
 * `origin`: only what differs from the content it holds, so writers in the room keep their place
 * and their own changes, and its format version and template pin into `meta` where they differ. A
 * room that holds no document takes the whole of it, as `writeRoomDocument` writes it. Throws, and
 * changes nothing, when the room holds what the schema cannot read.
 */
export function updateRoomDocument(doc: Doc, file: DocumentFile, options: RoomUpdateOptions): void {
  const { content, meta } = resolveRoomScope(doc, options.scope);
  const held = readContent(options.schema, content);
  const read = readDocumentFile(file, options.schema, { unknown: options.unknown });
  checkSuggestions(read.doc);
  const node = withElementIds(read.doc, { newId: options.newId });
  checkFormatVersion(meta);
  const template = cloneJson(file.template ?? null);
  const samePin = stableKey(meta.getAttr(TEMPLATE_KEY) ?? null) === stableKey(template);
  doc.transact(() => {
    if (!held) writeContent(content, withTemplateRegions(node, options.pageTemplate, template));
    else {
      const kept = withHeldRegions(
        withTemplateRegions(node, options.pageTemplate, template),
        held,
        samePin,
      );
      if (!held.eq(kept)) {
        const change = diffNodes(held, kept, { tables: tablesOf(content), shared: content });
        applyDocumentChange(content, options.schema, change);
      }
    }
    if (meta.getAttr(FORMAT_VERSION_KEY) !== DOCUMENT_FORMAT_VERSION)
      meta.setAttr(FORMAT_VERSION_KEY, DOCUMENT_FORMAT_VERSION);
    if (!samePin) meta.setAttr(TEMPLATE_KEY, template);
  }, options.origin ?? null);
}

/** The stored document a Yjs document holds, or `null` when its `content` is empty. */
export function readRoomDocument(doc: Doc, options: RoomReadOptions): DocumentFile | null {
  const { content, meta } = resolveRoomScope(doc, options.scope);
  const node = readContent(options.schema, content);
  if (!node) return null;
  checkFormatVersion(meta);
  node.check();
  const pin: unknown = meta.getAttr(TEMPLATE_KEY);
  const template = isTemplatePin(pin) ? cloneJson(pin) : null;
  return writeDocumentFile(node, { template, fragmentRules: options.fragmentRules });
}

/**
 * `encodeRoomDocument`: the Yjs update that builds a room holding a stored document, for a room
 * server's seed. Throws, naming it, where the room would hold what its write guard refuses, which
 * would refuse every honest writer's change near it.
 */
export function encodeRoomDocument(file: DocumentFile, options: RoomWriteOptions): Uint8Array {
  const doc = new Doc();
  try {
    writeRoomDocument(doc, file, options);
    const fault = guardedShapeFault(resolveRoomScope(doc, options.scope), options.schema);
    if (fault) throw new Error(`The room's write guard would refuse ${fault}.`);
    return encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

/**
 * `decodeRoomDocument`: the stored document a room's state holds, from a Yjs update such as a room
 * server stores, for readers outside the room; `null` for a room with no document.
 */
export function decodeRoomDocument(
  update: Uint8Array,
  options: RoomReadOptions,
): DocumentFile | null {
  const doc = new Doc();
  try {
    applyUpdate(doc, update);
    return readRoomDocument(doc, options);
  } finally {
    doc.destroy();
  }
}

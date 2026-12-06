// The document's outline: its headings in order, with their level, text and element id, each once
// though the pages split it, and the one the selection is under, for a host's navigation panel; and
// the span of content a heading heads, for a host that scopes a review or a comparison to it.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { headingLevel } from '../model/contents/contents-kinds.js';
import { holdsStructuralHeadings } from '../model/contents/structural-heading.js';
import {
  catalogDocument,
  ELEMENT_KINDS,
  getRegionKind,
  type TemplateFile,
} from '../model/index.js';
import { splitPartOf } from '../model/pagination/split-part.js';
import { isSectionNode } from '../model/schema/document-structure.js';
import { isString } from '../utils/value-guards.js';
import { changedChildren, previousVersion } from './child-sums.js';

/**
 * A heading of an outline, whichever it is read from: the editor's state (`listOutline`), a stored
 * document (`listStoredOutline`) or the pages (`listPageOutline`), each adding what its input knows.
 */
export interface OutlineEntry {
  readonly elementId: string | null;
  readonly level: number;
  readonly text: string;
  /** Its number as the template numbers it, when the outline is given the template; else empty. */
  readonly number: string;
}

/** A heading of the editor's outline (`listOutline`). */
export interface EditorOutlineEntry extends OutlineEntry {
  /** The position just inside the heading. */
  readonly pos: number;
  /** Whether the selection is under this heading: the last heading at or before it. */
  readonly active: boolean;
  /** The highlight it is under: its own, or else the nearest heading's above it; else null. */
  readonly highlight: string | null;
}

/** How the outline reads the document. */
export interface OutlineOptions {
  /** Highlights by heading element id, such as a review's scope; each covers its subheadings. */
  readonly highlights?: ReadonlyMap<string, string> | undefined;
}

interface Span {
  readonly from: number;
  to: number;
}
const spansByDocument = new WeakMap<ProseMirrorNode, Map<number, Span>>();

// Outline, highlights and stored review scopes use the same heading boundaries. The immutable
// document is scanned once, even when a caller asks for every heading's span separately.
function spansOf(doc: ProseMirrorNode): Map<number, Span> {
  const kept = spansByDocument.get(doc);
  if (kept) return kept;
  const spans = new Map<number, Span>();
  const open: { level: number; span: Span }[] = [];
  let prior: { id: string | null; span: Span; index: number } | null = null;
  let bodyEnd = 0;
  doc.descendants((node, pos) => {
    if (getRegionKind(node) === 'content') bodyEnd = pos + node.nodeSize - 1;
    if (node.type.name !== 'heading') return !node.isTextblock && holdsStructuralHeadings(node);
    if (node.attrs.docTitle === true) return false;
    const id = elementIdOf(node);
    const index = splitPartOf(node) ?? 0;
    // A projected continuation extends its preceding part's span.
    if (prior && index === prior.index + 1 && prior.id === id) {
      prior.index = index;
      spans.set(pos, prior.span);
      return false;
    }
    const level = headingLevel(node);
    while ((open.at(-1)?.level ?? 0) >= level) {
      const previous = open.pop();
      if (previous) previous.span.to = pos;
    }
    const span = { from: pos, to: pos + node.nodeSize };
    open.push({ level, span });
    spans.set(pos, span);
    prior = { id, span, index };
    return false;
  });
  const end = doc.lastChild?.type.name === 'page_section' ? bodyEnd : doc.content.size;
  for (const { span } of open) span.to = Math.max(span.to, end);
  spansByDocument.set(doc, spans);
  return spans;
}

const elementIdOf = (node: ProseMirrorNode) =>
  isString(node.attrs.dataId) ? node.attrs.dataId : null;

// A heading inside a node: where it starts, from the node's content start, and whether it is in a
// section's content, where the template numbers it.
interface Found {
  readonly offset: number;
  readonly node: ProseMirrorNode;
  readonly numbered: boolean;
}
const foundInside = new WeakMap<ProseMirrorNode, readonly Found[]>();

// The headings of the document's structure in a child of a node, from the node's content start.
function headingsOfChild(
  child: ProseMirrorNode,
  { offset, content }: { readonly offset: number; readonly content: boolean },
  previous: ProseMirrorNode | null,
): readonly Found[] {
  if (child.type.name === 'heading') {
    return child.attrs.docTitle === true ? [] : [{ offset, node: child, numbered: content }];
  }
  if (child.isTextblock || !holdsStructuralHeadings(child)) return [];
  return headingsInside(child, previous).map((each) => ({
    ...each,
    offset: offset + 1 + each.offset,
    numbered: content || each.numbered,
  }));
}

// The headings inside a node from those of its version before: those before and after the
// children it changed are kept, the ones after moved by the change in size, and only the changed
// children are read.
function changedHeadings(
  node: ProseMirrorNode,
  previous: ProseMirrorNode,
  before: readonly Found[],
): Found[] {
  const { start, end, endBefore } = changedChildren(node, previous);
  const now = node.content.content;
  const then = previous.content.content;
  let from = 0;
  for (let index = 0; index < start; index += 1) from += now[index]?.nodeSize ?? 0;
  let toBefore = from;
  for (let index = start; index < endBefore; index += 1) toBefore += then[index]?.nodeSize ?? 0;
  const replaced = end - start === 1 && endBefore - start === 1 ? (then[start] ?? null) : null;
  const content = getRegionKind(node) === 'content';
  const found = before.filter((each) => each.offset < from);
  let to = from;
  for (let index = start; index < end; index += 1) {
    const child = now[index];
    if (!child) continue;
    found.push(...headingsOfChild(child, { offset: to, content }, replaced));
    to += child.nodeSize;
  }
  for (const each of before) {
    if (each.offset >= toBefore) found.push({ ...each, offset: each.offset + to - toBefore });
  }
  return found;
}

// The headings of the document's structure inside a node, kept by node; a new version of a node,
// given its version before, reads again only the children it changed (DOCE-OUTLINE-1.4).
function headingsInside(
  node: ProseMirrorNode,
  previous: ProseMirrorNode | null = null,
): readonly Found[] {
  const kept = foundInside.get(node);
  if (kept) return kept;
  // Only a version of the same kind of node holds its headings as this one does.
  const same = previous && previous !== node && previous.type === node.type;
  const before = same ? foundInside.get(previous) : undefined;
  let found: Found[];
  if (before && previous) found = changedHeadings(node, previous, before);
  else {
    found = [];
    const content = getRegionKind(node) === 'content';
    node.forEach((child, offset) => {
      found.push(...headingsOfChild(child, { offset, content }, null));
    });
  }
  foundInside.set(node, found);
  return found;
}

// The numbers the template gives the headings it numbers, in order, found again only when the
// headings it counts or the sections they are in change.
const numberings = new WeakMap<TemplateFile, { key: string; numbers: readonly string[] }>();

const TOC_KIND = { toc: ELEMENT_KINDS.toc };

function headingNumbers(
  doc: ProseMirrorNode,
  template: TemplateFile,
  counted: { readonly key: string; readonly positions: readonly number[] },
): readonly string[] {
  const kept = numberings.get(template);
  if (kept?.key === counted.key) return kept.numbers;
  const byPos = new Map(
    (catalogDocument(doc, template, TOC_KIND).toc ?? []).map((entry) => [entry.pos, entry.number]),
  );
  const numbers = counted.positions.map((pos) => byPos.get(pos)?.trim() ?? '');
  numberings.set(template, { key: counted.key, numbers });
  return numbers;
}

/** A heading of the outline as the document holds it, before the selection is read. */
export interface OutlineHeading extends OutlineEntry {
  /** The position just inside the heading. */
  readonly pos: number;
}

/**
 * The document's headings, in order, each with an element id once though the pages split it,
 * numbered as the template numbers them when it is given. It reads the headings kept for each
 * block and numbers them again only when what the template counts changes, so it needs no editor
 * state and is cheap on each state the editor takes (DOCE-OUTLINE-1.4).
 */
export function listOutlineHeadings(
  doc: ProseMirrorNode,
  template?: TemplateFile,
): readonly OutlineHeading[] {
  const kept = outlinesByDocument.get(doc);
  if (kept && kept.template === template) return kept.headings;
  const headings = findOutlineHeadings(doc, previousVersion(recentDocuments, doc), template);
  outlinesByDocument.set(doc, { template, headings });
  return headings;
}

// The last outline found for each document, which the outline, the search results and the stored
// outline read again for the same document.
const outlinesByDocument = new WeakMap<
  ProseMirrorNode,
  { template: TemplateFile | undefined; headings: readonly OutlineHeading[] }
>();

// The documents outlined lately, each compared with the one most like it.
const recentDocuments: ProseMirrorNode[] = [];

// A heading's text, kept by node, so the headings a key left alone are not read again.
const headingTexts = new WeakMap<ProseMirrorNode, string>();
function textOf(node: ProseMirrorNode): string {
  let text = headingTexts.get(node);
  if (text === undefined) {
    text = node.textContent;
    headingTexts.set(node, text);
  }
  return text;
}

function findOutlineHeadings(
  doc: ProseMirrorNode,
  previous: ProseMirrorNode | null,
  template?: TemplateFile,
): OutlineHeading[] {
  const headings: { -readonly [K in keyof OutlineHeading]: OutlineHeading[K] }[] = [];
  const counted = { key: '', positions: [] as number[] };
  const numberedAt: number[] = [];
  const seen = new Set<string>();
  let prior: { heading: (typeof headings)[number]; index: number } | null = null;
  // Takes a heading at a position: a projected continuation extends its preceding part; ordinary
  // duplicate ids still appear once.
  const take = ({ node, numbered }: Found, pos: number) => {
    const id = elementIdOf(node);
    const index = splitPartOf(node) ?? 0;
    if (prior && index === prior.index + 1 && prior.heading.elementId === id) {
      prior.heading.text += textOf(node);
      prior.index = index;
      return;
    }
    const level = headingLevel(node);
    const heading = { elementId: id, level, text: textOf(node), number: '', pos: pos + 1 };
    prior = { heading, index };
    const isCounted = numbered && index === 0;
    if (isCounted) {
      counted.key += `,${String(level)}${node.attrs.numbered === false ? '-' : ''}`;
      counted.positions.push(pos);
    }
    if (id && seen.has(id)) return;
    if (id) seen.add(id);
    if (isCounted) numberedAt[headings.length] = counted.positions.length - 1;
    headings.push(heading);
  };
  // The one section a key changed is read from its version before.
  const changed = previous ? changedChildren(doc, previous) : null;
  const replaced =
    changed && changed.end - changed.start === 1 && changed.endBefore - changed.start === 1
      ? (previous?.child(changed.start) ?? null)
      : null;
  doc.forEach((child, offset, index) => {
    if (isSectionNode(child)) counted.key += `|${String(child.attrs.sectionName)}`;
    if (child.type.name === 'heading') {
      if (child.attrs.docTitle !== true) take({ offset: 0, node: child, numbered: false }, offset);
      return;
    }
    if (child.isTextblock || !holdsStructuralHeadings(child)) return;
    const before = changed && index === changed.start ? replaced : null;
    for (const each of headingsInside(child, before)) take(each, offset + 1 + each.offset);
  });
  if (!template || !counted.positions.length) return headings;
  const numbers = headingNumbers(doc, template, counted);
  headings.forEach((heading, index) => {
    const at = numberedAt[index];
    if (at !== undefined) heading.number = numbers[at] ?? '';
  });
  return headings;
}

/**
 * The document's headings, in order, with the one the selection is under, numbered as the template
 * numbers them when it is given.
 */
export function listOutline(
  state: EditorState,
  template?: TemplateFile,
  { highlights }: OutlineOptions = {},
): EditorOutlineEntry[] {
  const found = listOutlineHeadings(state.doc, template);
  const head = state.selection.head;
  let active = -1;
  found.forEach((entry, index) => {
    if (entry.pos <= head + 1) active = index;
  });
  const under = highlightsUnder(found, highlights);
  return found.map((entry, index) => ({
    ...entry,
    active: index === active,
    highlight: under[index] ?? null,
  }));
}

// Each heading's highlight: its own, or else the one of the nearest heading above it.
function highlightsUnder(
  entries: readonly { readonly elementId: string | null; readonly level: number }[],
  highlights: ReadonlyMap<string, string> | undefined,
): (string | null)[] {
  if (!highlights?.size) return entries.map(() => null);
  const open: { level: number; highlight: string | null }[] = [];
  return entries.map(({ elementId, level }) => {
    while ((open.at(-1)?.level ?? 0) >= level) open.pop();
    const highlight = (elementId && highlights.get(elementId)) || (open.at(-1)?.highlight ?? null);
    open.push({ level, highlight });
    return highlight;
  });
}

/**
 * The span a structural heading heads: from the heading to the next structural heading of its
 * level or above, or else to the end of the document's last content; null for a position that
 * holds no structural heading.
 */
export function findHeadingSectionSpan(
  doc: ProseMirrorNode,
  pos: number,
): { readonly from: number; readonly to: number } | null {
  const span = spansOf(doc).get(pos);
  return span ? { ...span } : null;
}

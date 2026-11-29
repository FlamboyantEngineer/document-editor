// The document's outline: its headings in order, with their level, text and element id, each once
// though the pages split it, and the one the selection is under, for a host's navigation panel; and
// the span of content a heading heads, for a host that scopes a review or a comparison to it.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { headingLevel } from '../model/contents/contents-kinds.js';
import { holdsStructuralHeadings } from '../model/contents/structural-heading.js';
import { catalogDocument, ELEMENT_KINDS, regionKind, type TemplateFile } from '../model/index.js';
import { splitPartOf } from '../model/pagination/split-part.js';

/** A heading of the outline. */
export interface OutlineEntry {
  readonly elementId: string | null;
  readonly level: number;
  readonly text: string;
  /** Its number as the template numbers it, when the outline is given the template; else empty. */
  readonly number: string;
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

type Heading = Omit<OutlineEntry, 'active' | 'highlight' | 'number' | 'text'> & { text: string };
interface Span {
  readonly from: number;
  to: number;
}
interface Structure {
  headings: Heading[];
  spans: Map<number, Span>;
}
const byDocument = new WeakMap<ProseMirrorNode, Structure>();

// Outline, highlights and stored review scopes use the same heading boundaries. The immutable
// document is scanned once, even when a caller asks for every heading's span separately.
function structureOf(doc: ProseMirrorNode): Structure {
  const kept = byDocument.get(doc);
  if (kept) return kept;
  const headings: Heading[] = [];
  const spans = new Map<number, Span>();
  const seen = new Set<string>();
  const open: { level: number; span: Span }[] = [];
  let prior: { heading: Heading; span: Span; index: number } | null = null;
  // A projected continuation extends its preceding part; ordinary duplicate ids still appear once.
  const continuation = (node: ProseMirrorNode, pos: number, id: string | null) => {
    const index = splitPartOf(node) ?? 0;
    if (!prior || index !== prior.index + 1 || prior.heading.elementId !== id) return false;
    prior.heading.text += node.textContent;
    prior.index = index;
    spans.set(pos, prior.span);
    return true;
  };
  let bodyEnd = 0;
  doc.descendants((node, pos) => {
    if (regionKind(node) === 'content') bodyEnd = pos + node.nodeSize - 1;
    if (node.type.name !== 'heading') return !node.isTextblock && holdsStructuralHeadings(node);
    if (node.attrs.docTitle === true) return false;
    const id = typeof node.attrs.dataId === 'string' ? node.attrs.dataId : null;
    if (continuation(node, pos, id)) return false;
    const level = headingLevel(node);
    while ((open.at(-1)?.level ?? 0) >= level) {
      const previous = open.pop();
      if (previous) previous.span.to = pos;
    }
    const span = { from: pos, to: pos + node.nodeSize };
    open.push({ level, span });
    spans.set(pos, span);
    const heading = { elementId: id, level, text: node.textContent, pos: pos + 1 };
    prior = { heading, span, index: splitPartOf(node) ?? 0 };
    if (id && seen.has(id)) return false;
    headings.push(heading);
    if (id) seen.add(id);
    return false;
  });
  const end = doc.lastChild?.type.name === 'page_section' ? bodyEnd : doc.content.size;
  for (const { span } of open) span.to = Math.max(span.to, end);
  const structure = { headings, spans };
  byDocument.set(doc, structure);
  return structure;
}

/**
 * The document's headings, in order, with the one the selection is under, numbered as the template
 * numbers them when it is given.
 */
export function documentOutline(
  state: EditorState,
  template?: TemplateFile,
  { highlights }: OutlineOptions = {},
): OutlineEntry[] {
  const numbers = new Map(
    template
      ? (catalogDocument(state.doc, template, ELEMENT_KINDS).toc ?? []).map((entry) => [
          entry.pos,
          entry.number,
        ])
      : [],
  );
  const found = structureOf(state.doc).headings;
  const head = state.selection.head;
  let active = -1;
  found.forEach((entry, index) => {
    if (entry.pos <= head + 1) active = index;
  });
  const under = highlightsUnder(found, highlights);
  return found.map((entry, index) => ({
    ...entry,
    number: numbers.get(entry.pos - 1)?.trim() ?? '',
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
export function headingSectionSpan(
  doc: ProseMirrorNode,
  pos: number,
): { readonly from: number; readonly to: number } | null {
  const span = structureOf(doc).spans.get(pos);
  return span ? { ...span } : null;
}

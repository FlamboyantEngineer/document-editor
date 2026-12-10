// What a page header or footer holds of stored content, and where the body-only kinds may stand in
// the body. A region repeats on every page beside the body, so the blocks that only mean something
// in the body's flow are not for it: a manual page break (the region does not break pages), a list
// of contents, figures or tables (the whole list on every page) and a footnote marker (its note is
// the body's). Content read for a region, such as its HTML source, leaves them out and names them;
// a stored template that holds one has a problem. In the body, a page break stands in no table cell
// or list item, and a footnote, a script or a template block never in its own kind.

import { isFields, isString } from '../../utils/value-guards.js';
import type { StoredContent, StoredNode } from './document-format.js';

/** A kind of body-only content a page header or footer leaves out. */
export type BodyOnlyKind = 'pageBreak' | 'contents' | 'figures' | 'tables' | 'footnote';

/** Region content without its body-only parts, and the kinds left out, in the order first met. */
interface RegionContent {
  readonly content: StoredContent;
  readonly leftOut: readonly BodyOnlyKind[];
}

/** How each body-only kind is named in a template problem. */
export const BODY_ONLY_NAMES: Readonly<Record<BodyOnlyKind, string>> = {
  pageBreak: 'a page break',
  contents: 'a list of contents',
  figures: 'a list of figures',
  tables: 'a list of tables',
  footnote: 'a footnote marker',
};

// The body-only kind of a list of contents, by its stored `kind`.
const LIST_KINDS = new Map<string, BodyOnlyKind>([
  ['toc', 'contents'],
  ['figures', 'figures'],
  ['tables', 'tables'],
]);

/** A stored node's type and attributes, as read before the rest of it is checked. */
type TypedNode = Pick<StoredNode, 'type'> & { readonly attrs?: unknown };

/** The body-only kind a stored node is, or null when a page header or footer can hold it. */
function bodyOnlyKind(node: TypedNode): BodyOnlyKind | null {
  if (node.type === 'pageBreak') return 'pageBreak';
  if (node.type === 'footnote') return 'footnote';
  if (node.type !== 'contents') return null;
  const kind = isFields(node.attrs) ? node.attrs.kind : undefined;
  return (isString(kind) ? LIST_KINDS.get(kind) : undefined) ?? 'contents';
}

/** Where the first body-only node of region content is, as `[0].content[2]`, and its kind. */
export function firstBodyOnly(
  content: readonly StoredNode[],
  path = '',
): { path: string; kind: BodyOnlyKind } | null {
  for (const [index, node] of content.entries()) {
    const at = `${path}[${String(index)}]`;
    const kind = bodyOnlyKind(node);
    if (kind) return { path: at, kind };
    const inner = node.content ? firstBodyOnly(node.content, `${at}.content`) : null;
    if (inner) return inner;
  }
  return null;
}

// The nodes a node of their own kind may not hold, at any depth, by their schema type: a footnote's
// text holds no footnote marker, a script's output no script and a template block no template block.
const NOT_IN_OWN_KIND = new Map([
  ['footnote_reference', 'a footnote marker'],
  ['script_block', 'a script block'],
  ['dynamic_template', 'a template block'],
]);

// The nodes a page break breaks no page in, at any depth: a table's cell and a list's item.
const NO_PAGE_BREAK = new Set(['table_cell', 'table_header', 'list_item']);

/**
 * Why a node of schema type `type` may not stand where it is read, `within` the schema types
 * holding it, outermost first, as `a page break cannot stand in table_cell`, or null where it may:
 * a page break in a table cell or a list item, where it breaks no page, and a footnote marker, a
 * script or a template block inside one of its own kind (DOCE-FORMAT-1.9).
 */
export function misplacedBodyOnly(type: string, within: readonly string[]): string | null {
  const own = NOT_IN_OWN_KIND.get(type);
  if (own !== undefined && within.includes(type)) return `${own} cannot stand in ${type}`;
  const holder = within.findLast((each) => NO_PAGE_BREAK.has(each));
  return type === 'page_break' && holder !== undefined
    ? `${BODY_ONLY_NAMES.pageBreak} cannot stand in ${holder}`
    : null;
}

function keptOf(content: readonly StoredNode[], leftOut: Set<BodyOnlyKind>): StoredNode[] {
  const kept: StoredNode[] = [];
  for (const node of content) {
    const kind = bodyOnlyKind(node);
    if (kind) leftOut.add(kind);
    else kept.push(node.content ? { ...node, content: keptOf(node.content, leftOut) } : node);
  }
  return kept;
}

/** Region content without the body-only nodes, at any depth, and the kinds it left out. */
export function regionContentOf(content: StoredContent): RegionContent {
  const leftOut = new Set<BodyOnlyKind>();
  const kept = keptOf(content, leftOut);
  return { content: kept, leftOut: [...leftOut] };
}

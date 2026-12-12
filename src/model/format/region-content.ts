// What a page header or footer holds of stored content, and where the body-only kinds may stand in
// the body. A region repeats on every page beside the body, so the blocks that only mean something
// in the body's flow are not for it: a manual page break (the region does not break pages), a list
// of contents, figures or tables (the whole list on every page) and a footnote marker (its note is
// the body's). Content read for a region, such as its HTML source, leaves those nodes out and names
// them. A list token stays as authored. In the body, a page break stands in no table cell or list
// item, and a footnote, a script or a template block never in its own kind.

import { Fragment, type Node as ProseMirrorNode } from 'prosemirror-model';
import { isString } from '../../utils/value-guards.js';
import { storedListToken } from '../templates/template-content.js';
import { STORED_NODE_TYPES, type StoredContent, type StoredNode } from './document-format.js';
import { writeStoredContent } from './document-format-write.js';
import { BODY_ONLY_NAMES, type BodyOnlyKind } from './region-body-only.js';

/** Kept region content, the node kinds left out and the list tokens still in the source. */
interface RegionContent {
  readonly content: StoredContent;
  readonly leftOut: readonly BodyOnlyKind[];
  readonly listTokens: readonly string[];
}

// The body-only kind of a list of contents, by its stored `kind`.
const LIST_KINDS = new Map<string, BodyOnlyKind>([
  ['toc', 'contents'],
  ['figures', 'figures'],
  ['tables', 'tables'],
]);

/** The body-only kind a stored node is, or null when a page header or footer can hold it. */
function bodyOnlyKind(type: string, kind: string | undefined): BodyOnlyKind | null {
  if (type === 'pageBreak') return 'pageBreak';
  if (type === 'footnote') return 'footnote';
  if (type !== 'contents') return null;
  return (kind ? LIST_KINDS.get(kind) : undefined) ?? 'contents';
}

function* regionNodes(
  content: readonly StoredNode[],
  path = '',
): Generator<{ node: StoredNode; path: string }> {
  for (const [index, node] of content.entries()) {
    const at = `${path}[${String(index)}]`;
    yield { node, path: at };
    if (node.content) yield* regionNodes(node.content, `${at}.content`);
  }
}

/** The path and name of the first body-only node or list token in the region. */
export function firstBodyOnly(content: StoredContent): { path: string; name: string } | null {
  for (const { node, path } of regionNodes(content)) {
    const storedKind: unknown = node.attrs?.kind;
    const kind = bodyOnlyKind(node.type, isString(storedKind) ? storedKind : undefined);
    if (kind) return { path, name: BODY_ONLY_NAMES[kind] };
    const token = storedListToken(node);
    if (token) return { path, name: `the list token {{${token}}}` };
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
  if (type !== 'page_break') return null;
  const holder = within.findLast((each) => NO_PAGE_BREAK.has(each));
  return holder !== undefined ? `${BODY_ONLY_NAMES.pageBreak} cannot stand in ${holder}` : null;
}

function withKeptChildren(node: ProseMirrorNode, inner: Fragment): ProseMirrorNode | null {
  if (inner === node.content) return node;
  if (node.type.validContent(inner)) return node.copy(inner);
  // An emptied quote or cell should still have a paragraph a writer can type into. The schema's
  // default block may be a widget.
  const paragraph = node.type.schema.nodes.paragraph;
  if (!inner.childCount && paragraph) {
    const empty = Fragment.from(paragraph.create());
    if (node.type.validContent(empty)) return node.copy(empty);
  }
  return node.type.createAndFill(node.attrs, inner, node.marks);
}

function keptOf(content: Fragment, leftOut?: Set<BodyOnlyKind>): Fragment {
  const kept: ProseMirrorNode[] = [];
  content.forEach((node) => {
    const type = STORED_NODE_TYPES[node.type.name]?.type ?? node.type.name;
    const tocType: unknown = node.attrs.tocType;
    const kind = bodyOnlyKind(type, isString(tocType) ? tocType : undefined);
    if (kind) {
      leftOut?.add(kind);
      return;
    }
    const inner = node.childCount ? keptOf(node.content, leftOut) : node.content;
    const next = withKeptChildren(node, inner);
    if (next) kept.push(next);
  });
  return kept.length === content.childCount &&
    kept.every((node, index) => node === content.child(index))
    ? content
    : Fragment.from(kept);
}

/** Region content without the body-only nodes, at any depth, and the kinds it left out. */
export function regionContentOf(content: Fragment): RegionContent {
  const leftOut = new Set<BodyOnlyKind>();
  const stored = writeStoredContent(keptOf(content, leftOut));
  const listTokens = new Set<string>();
  for (const { node } of regionNodes(stored)) {
    const token = storedListToken(node);
    if (token) listTokens.add(token);
  }
  return { content: stored, leftOut: [...leftOut], listTokens: [...listTokens] };
}

/** The blocks a page region can show, with body-only blocks and markers left out. */
export const regionBlocksOf = (content: Fragment): Fragment => keptOf(content);

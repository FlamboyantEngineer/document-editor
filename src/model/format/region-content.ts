// What a page header or footer holds of stored content. A region repeats on every page beside the
// body, so the blocks that only mean something in the body's flow are not for it: a manual page
// break (the region does not break pages), a list of contents, figures or tables (the whole list on
// every page) and a footnote marker (its note is the body's). Content read for a region, such as
// its HTML source, leaves them out and names them; a stored template that holds one has a problem.

import { isString } from '../../utils/value-guards.js';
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

/** The body-only kind a stored node is, or null when a page header or footer can hold it. */
function bodyOnlyKind(node: StoredNode): BodyOnlyKind | null {
  if (node.type === 'pageBreak') return 'pageBreak';
  if (node.type === 'footnote') return 'footnote';
  if (node.type !== 'contents') return null;
  const kind = node.attrs?.kind;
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

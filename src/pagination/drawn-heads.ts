// The parts a page's or a container's kept set of forced lines drew laid out with the part that
// continues them (DOCE-PAGINATION-3.7): a part's last line follows the first words of the part
// after it, so the set is kept only while the same part continues each.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { DecorationSet } from 'prosemirror-view';
import { continuingByPart, type ContinuingParts, type ForcedBlock } from './forced-blocks.js';
import type { Builder } from './forced-sets.js';

/** Split blocks' parts drawn laid out with the part after them, each with that part. */
export type Heads = (readonly [ProseMirrorNode, ProseMirrorNode])[];

/** Whether the same parts continue the heads a kept decoration set was drawn with. */
export function sameHeads(heads: Heads, doc: ProseMirrorNode): boolean {
  const byPart = continuingByPart(doc);
  return heads.every(([part, next]) => byPart.get(part) === next);
}

/** The forced blocks that a later part continues, each with that part, added to `into` too. */
export function headsOf(
  forced: readonly ForcedBlock[],
  continuing: ContinuingParts,
  into: Heads,
): Heads {
  const heads = forced.flatMap(({ node, pos }) => {
    const next = continuing.get(pos);
    return next ? [[node, next] as const] : [];
  });
  into.push(...heads);
  return heads;
}

/**
 * A container's kept set, while its scope and the parts that continue the heads it drew are the
 * same, those heads added to `heads`; undefined when it is drawn again.
 */
export function keptNested(
  builder: Builder & { readonly doc: ProseMirrorNode },
  container: ProseMirrorNode,
  at: { readonly scope: string | null; readonly heads: Heads },
): DecorationSet | undefined {
  const kept = builder.nested.get(container);
  if (kept?.scope !== at.scope || !kept.heads || !sameHeads(kept.heads, builder.doc))
    return undefined;
  for (const head of kept.heads) at.heads.push(head);
  return kept.set;
}

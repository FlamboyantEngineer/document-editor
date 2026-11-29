// How many pages a run reads: the page nodes whose children it walks, by any of the node's walks,
// as a test counts the work a transaction does page by page.

import { Node } from 'prosemirror-model';
import { vi } from 'vitest';

const WALKS = ['forEach', 'descendants', 'nodesBetween'] as const;

/** The number of distinct page nodes whose children `run` walks. */
export function pagesVisited(run: () => void): number {
  const pages = new Set<Node>();
  const spies = WALKS.map((walk) => {
    const original = Node.prototype[walk] as (this: Node, ...args: unknown[]) => unknown;
    return vi.spyOn(Node.prototype, walk).mockImplementation(function (
      this: Node,
      ...args: unknown[]
    ) {
      if (this.type.name === 'page') pages.add(this);
      return original.apply(this, args);
    } as never);
  });
  try {
    run();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return pages.size;
}

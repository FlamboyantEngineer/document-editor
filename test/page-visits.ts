// How many pages a run reads: the page nodes whose children it walks, by any of the node's walks,
// as a test counts the work a transaction does page by page.

import { Node } from 'prosemirror-model';
import { vi } from 'vitest';

// The node's walks as properties, so the originals can be kept and called on their node.
interface NodeWalks {
  forEach: (this: Node, each: Parameters<Node['forEach']>[0]) => void;
  descendants: (this: Node, each: Parameters<Node['descendants']>[0]) => void;
  nodesBetween: (this: Node, ...args: Parameters<Node['nodesBetween']>) => void;
}

/** The number of distinct page nodes whose children `run` walks. */
export function pagesVisited(run: () => void): number {
  const pages = new Set<Node>();
  const walks: NodeWalks = Node.prototype;
  const { forEach, descendants, nodesBetween } = walks;
  const visit = (node: Node) => {
    if (node.type.name === 'page') pages.add(node);
  };
  const spies = [
    vi.spyOn(Node.prototype, 'forEach').mockImplementation(function (this: Node, each) {
      visit(this);
      forEach.call(this, each);
    }),
    vi.spyOn(Node.prototype, 'descendants').mockImplementation(function (this: Node, each) {
      visit(this);
      descendants.call(this, each);
    }),
    vi.spyOn(Node.prototype, 'nodesBetween').mockImplementation(function (this: Node, ...args) {
      visit(this);
      nodesBetween.call(this, ...args);
    }),
  ];
  try {
    run();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return pages.size;
}

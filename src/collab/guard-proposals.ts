import type { Node } from 'prosemirror-model';
import { breakOf } from '../engine/suggested-breaks.js';
import {
  listSuggestions,
  type Suggestion,
  suggestionOfPart,
  unbrokenTextOf,
} from '../engine/suggestion-decisions.js';
import { isString } from '../utils/value-guards.js';

interface ProposalIndex {
  readonly list: readonly Suggestion[];
  readonly byId: ReadonlyMap<string, { suggestion: Suggestion; signature: string }>;
  readonly signatures: ReadonlySet<string>;
}

const indexes = new WeakMap<Node, ProposalIndex>();

// The element a suggested block is: its id, or for a holder that has none, such as a table's, the
// id of the element it holds, so one table never reads as another.
function elementOf(node: Node): string {
  const own: unknown = node.attrs.dataId;
  if (isString(own)) return own;
  const held: unknown = node.lastChild?.attrs.dataId;
  return isString(held) ? `${node.type.name}:${held}` : node.type.name;
}

// The blocks each suggestion marks, by the id of the suggestion their part belongs to (a part
// joined to another by a comment thread is that suggestion's), in document order: each block's kind and element
// id, so a change of the blocks a suggestion holds changes its signature as a change of its text
// does.
function suggestedBlocks(doc: Node): Map<string, string[]> {
  const blocks = new Map<string, string[]>();
  doc.descendants((node) => {
    const id: unknown = node.attrs.suggestionSplitId;
    const kind: unknown = node.attrs.suggestionSplitKind;
    if (isString(id) && id && isString(kind)) {
      const element = elementOf(node);
      const owner = suggestionOfPart(doc, id) ?? id;
      blocks.set(owner, [...(blocks.get(owner) ?? []), `${kind}:${element}`]);
    }
    const pending = breakOf(node);
    if (pending) {
      const owner = suggestionOfPart(doc, pending.id) ?? pending.id;
      blocks.set(owner, [
        ...(blocks.get(owner) ?? []),
        `break-${pending.change}:${elementOf(node)}`,
      ]);
    }
    return !node.isTextblock;
  });
  return blocks;
}

/** Immutable documents share one linear proposal index across snapshots and permission checks. */
export function readGuardProposals(node: Node): ProposalIndex {
  const previous = indexes.get(node);
  if (previous) return previous;
  const list = listSuggestions(node);
  const blocks = suggestedBlocks(node);
  const byId = new Map<string, { suggestion: Suggestion; signature: string }>();
  const signatures = new Set<string>();
  for (const suggestion of list) {
    // Its text without the paragraph breaks between its blocks: another writer's suggested break
    // inside it, a suggestion of its own (DOCE-SUGGESTIONS-1.4), leaves it the same, each word once.
    const { inserted, deleted } = unbrokenTextOf(node, suggestion.id);
    const signature = JSON.stringify({
      id: suggestion.id,
      author: suggestion.author,
      inserted,
      deleted,
      formatted: suggestion.formatted,
      blocks: blocks.get(suggestion.id) ?? [],
    });
    byId.set(suggestion.id, { suggestion, signature });
    signatures.add(signature);
  }
  const index = { list, byId, signatures };
  indexes.set(node, index);
  return index;
}

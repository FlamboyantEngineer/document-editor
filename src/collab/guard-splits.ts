import type { Mark, Node } from 'prosemirror-model';

// The suggested splits and joins of a document, by suggestion id: the blocks each strikes, and
// whether it inserts a block beside them, which a suggested deletion of whole blocks does not.
interface SuggestedSplit {
  readonly struck: Node[];
  inserts: boolean;
}

const splitsOf = new WeakMap<Node, ReadonlyMap<string, SuggestedSplit>>();

function readSplits(doc: Node): ReadonlyMap<string, SuggestedSplit> {
  const known = splitsOf.get(doc);
  if (known) return known;
  const splits = new Map<string, SuggestedSplit>();
  doc.descendants((node) => {
    const id: unknown = node.attrs.suggestionSplitId;
    const kind: unknown = node.attrs.suggestionSplitKind;
    if (typeof id === 'string' && id && (kind === 'deletion' || kind === 'insertion')) {
      const split = splits.get(id) ?? { struck: [], inserts: false };
      if (kind === 'deletion') split.struck.push(node);
      else split.inserts = true;
      splits.set(id, split);
    }
    return !node.isTextblock;
  });
  splitsOf.set(doc, splits);
  return splits;
}

// Whether a mark is a suggestion other than the split's own, by a writer other than the actor.
const othersSuggestion = (mark: Mark, split: string, actor: string | null) =>
  (mark.type.name === 'insertion' || mark.type.name === 'deletion') &&
  mark.attrs.dataId !== split &&
  (actor === null || mark.attrs.dataAuthor !== actor);

function holdsOthers(node: Node, split: string, actor: string | null): boolean {
  let held = false;
  node.descendants((child) => {
    held ||= child.marks.some((mark) => othersSuggestion(mark, split, actor));
    return !held;
  });
  return held;
}

/**
 * Whether a change suggests splitting or joining a block that holds another writer's pending
 * suggestion: its halves or joined block would hold that suggestion's text as the splitter's own,
 * so deciding the split would decide it (DOCE-SUGGESTIONS-1.4).
 */
export function splitsOverOthers(before: Node, after: Node, actor: string | null): boolean {
  const previous = readSplits(before);
  for (const [id, split] of readSplits(after)) {
    if (!split.inserts || previous.has(id)) continue;
    if (split.struck.some((node) => holdsOthers(node, id, actor))) return true;
  }
  return false;
}

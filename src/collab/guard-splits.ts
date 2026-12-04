import type { Mark, Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { identityAttributesOf } from '../model/schema/element-attributes.js';
import { isString } from '../utils/value-guards.js';

interface Placed {
  readonly node: Node;
  readonly pos: number;
}

// The suggested splits and joins of a document, by suggestion id: the blocks each strikes and the
// blocks it inserts beside them; a suggested deletion of whole blocks inserts none.
interface SuggestedSplit {
  readonly struck: Placed[];
  readonly inserted: Placed[];
}

const splitsOf = new WeakMap<Node, ReadonlyMap<string, SuggestedSplit>>();

function readSplits(doc: Node): ReadonlyMap<string, SuggestedSplit> {
  const known = splitsOf.get(doc);
  if (known) return known;
  const splits = new Map<string, SuggestedSplit>();
  doc.descendants((node, pos) => {
    const id: unknown = node.attrs.suggestionSplitId;
    const kind: unknown = node.attrs.suggestionSplitKind;
    if (isString(id) && id && (kind === 'deletion' || kind === 'insertion')) {
      const split = splits.get(id) ?? { struck: [], inserted: [] };
      (kind === 'deletion' ? split.struck : split.inserted).push({ node, pos });
      splits.set(id, split);
    }
    return !node.isTextblock;
  });
  splitsOf.set(doc, splits);
  return splits;
}

const isSuggestion = (mark: Mark) =>
  mark.type.name === 'insertion' || mark.type.name === 'deletion';

// Whether a mark is a suggestion other than the split's own, by a writer other than the actor.
const othersSuggestion = (mark: Mark, split: string, actor: string | null) =>
  isSuggestion(mark) &&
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

// An inline node as a copy of it reads: without its marks, read with the run's, and without the
// identity a copy is given afresh (DOCE-SCHEMA-2.3), such as its element id.
function inlineCopy(node: Node): string {
  const identity = new Set(identityAttributesOf(node.type).map(({ name }) => name));
  const attrs = Object.entries(node.attrs).filter(([name]) => !identity.has(name));
  return JSON.stringify([node.type.name, attrs, node.content.toJSON()]);
}

// The text of blocks that holds another writer's suggestion, in order: runs of text with their
// marks other than the split's own suggestion marks, adjacent runs with the same marks joined. The
// text around them is the writer's to change, as a paste in a split changes it (DOCE-SUGGESTIONS-1.12).
function othersRunsOf(blocks: readonly Placed[], split: string, actor: string | null): string {
  const runs: { text: string; marks: string }[] = [];
  for (const { node } of blocks) {
    node.descendants((child) => {
      if (!child.isInline) return true;
      if (!child.marks.some((mark) => othersSuggestion(mark, split, actor))) return false;
      const marks = JSON.stringify(
        child.marks.filter((mark) => !isSuggestion(mark) || mark.attrs.dataId !== split),
      );
      const text = child.isText ? (child.text ?? '') : inlineCopy(child);
      const last = runs.at(-1);
      if (last?.marks === marks) last.text += text;
      else runs.push({ text, marks });
      return false;
    });
  }
  return JSON.stringify(runs);
}

/**
 * The document a change leaves, as the guard judges it: a writer's new suggested split or join
 * whose struck blocks hold another writer's pending suggestion must copy that suggestion's text
 * into the blocks it inserts, marks and all and in order, so the suggestion stays pending whichever
 * way the split is decided (DOCE-SUGGESTIONS-1.4); the text around it may change, as pasted
 * paragraphs change it (DOCE-SUGGESTIONS-1.12). Those copies are read as the split's own text,
 * which they are while it is pending, so the rest of the guard judges a split that copies nothing.
 * Null when such a split's inserted blocks do not copy the other writer's suggestion faithfully,
 * which would decide or change it with the split; a writer who may edit is then judged on the
 * document as it is.
 */
export function readSplitCopies(
  before: Node,
  after: Node,
  { actor, edit }: { actor: string | null; edit: boolean },
): Node | null {
  const previous = readSplits(before);
  const copied: { split: string; blocks: Placed[] }[] = [];
  for (const [id, split] of readSplits(after)) {
    if (!split.inserted.length || previous.has(id)) continue;
    if (!split.struck.some(({ node }) => holdsOthers(node, id, actor))) continue;
    if (othersRunsOf(split.struck, id, actor) !== othersRunsOf(split.inserted, id, actor))
      return edit ? after : null;
    copied.push({ split: id, blocks: split.inserted });
  }
  if (!copied.length) return after;
  const tr = EditorState.create({ doc: after }).tr;
  for (const { split, blocks } of copied) {
    for (const { node, pos } of blocks) {
      node.descendants((child, offset) => {
        const from = pos + 1 + offset;
        for (const mark of child.marks) {
          if (othersSuggestion(mark, split, actor))
            tr.removeMark(from, from + child.nodeSize, mark);
        }
        return !child.isInline;
      });
    }
  }
  return tr.doc;
}

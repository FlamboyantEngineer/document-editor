// What pasted content loses on its way in, so a paste makes copies and not second originals: the
// nodes a schema marks as not pastable, such as signatures, the review marks that tie text to a
// comment or a suggestion elsewhere, the element identities (DOCE-EDITING-1.5), and the kept nodes
// this editor did not copy, whose stored node would be written back as it came. A comment's anchor
// cut and pasted back is no copy: it comes in where no other anchor of its thread is left.

import { Fragment, type Mark, type Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { isString } from '../utils/value-guards.js';
import { clearCopiedIdentity } from './copied-identity.js';

/**
 * The marks that anchor text to a comment or record it as a suggested insertion or a suggested
 * change of formatting. A copy keeps the formatting itself, as a change it has taken: only the
 * record, which names the suggestion and its comment thread, would tie it to the original.
 */
const anchorMarks = new Set(['comment_highlight', 'insertion', 'format_change']);

/** The mark that records text as a suggested deletion. */
const deletion = 'deletion';

/**
 * Whether a mark ties text to a comment or a suggestion, rather than formats it: text that arrives
 * from elsewhere takes none of them from where it lands.
 */
export const isReviewMark = (mark: Mark): boolean =>
  anchorMarks.has(mark.type.name) || mark.type.name === deletion;

/** The nodes that hold a stored node the schema cannot read, kept whole (DOCE-FORMAT-1.5). */
const keptTypes = new Set(['kept_block', 'kept_inline']);

/** A kept node's stored node as JSON text, which tells one copied kept node from another; else null. */
export const keptStoredText = (node: ProseMirrorNode): string | null =>
  keptTypes.has(node.type.name) ? JSON.stringify(node.attrs.stored) : null;

// Whether a node is one a paste never brings in: a node type whose spec says `pastable: false`,
// content a suggestion deletes, which the copy reads as gone, or a kept node not among `copiedKept`.
function isLeftOut(node: ProseMirrorNode, copiedKept: ReadonlySet<string>): boolean {
  const kept = keptStoredText(node);
  return (
    node.type.spec.pastable === false ||
    node.attrs.suggestionSplitKind === deletion ||
    (kept !== null && !copiedKept.has(kept)) ||
    (node.isInline && node.marks.some((mark) => mark.type.name === deletion))
  );
}

/**
 * The comment threads whose anchors a fragment holds, deleted threads' records too; with `standing`,
 * only those with an anchor on text no suggestion deletes, as text cut while suggesting is.
 */
export function commentThreadsIn(fragment: Fragment, { standing = false } = {}): Set<string> {
  const threads = new Set<string>();
  fragment.descendants((node) => {
    if (standing && node.marks.some((mark) => mark.type.name === deletion)) return true;
    for (const mark of node.marks) {
      const thread: unknown = mark.attrs.commentId;
      if (mark.type.name === 'comment_highlight' && isString(thread)) threads.add(thread);
    }
    return true;
  });
  return threads;
}

/** What a paste keeps: kept nodes this editor copied, and comment anchors that came in whole. */
interface PastedKeeps {
  /** The stored nodes of the kept nodes this editor copied (`keptStoredText`). */
  readonly kept?: ReadonlySet<string> | undefined;
  /** Whether a pasted comment anchor of this thread comes in, as one cut out and pasted back. */
  readonly keepsThread?: ((thread: string) => boolean) | undefined;
}

interface CopyRules {
  readonly kept: ReadonlySet<string>;
  readonly keepsThread: (thread: string) => boolean;
}

const isKeptAnchor = (mark: Mark, rules: CopyRules) =>
  mark.type.name === 'comment_highlight' && rules.keepsThread(String(mark.attrs.commentId));

const withoutAnchors = (marks: readonly Mark[], rules: CopyRules) =>
  marks.filter((mark) => !anchorMarks.has(mark.type.name) || isKeptAnchor(mark, rules));

function copyNode(node: ProseMirrorNode, rules: CopyRules): ProseMirrorNode {
  const marks = withoutAnchors(node.marks, rules);
  if (node.isText) return marks.length === node.marks.length ? node : node.mark(marks);
  const content = copyFragment(node.content, rules);
  return content === node.content && marks.length === node.marks.length
    ? node
    : node.type.create(node.attrs, content, marks);
}

function copyFragment(fragment: Fragment, rules: CopyRules): Fragment {
  const nodes: ProseMirrorNode[] = [];
  let changed = false;
  fragment.forEach((node) => {
    if (isLeftOut(node, rules.kept)) {
      changed = true;
      return;
    }
    const copy = copyNode(node, rules);
    changed ||= copy !== node;
    nodes.push(copy);
  });
  return changed ? Fragment.fromArray(nodes) : fragment;
}

/**
 * Pasted content as a copy (DOCE-EDITING-5.2): nodes whose type is not pastable left out, text a
 * suggestion deletes left out, kept nodes left out unless their stored node is among `copiedKept`
 * (the ones this editor copied, as `keptStoredText` gives them), the comment, insertion and format
 * change marks taken off the rest, except the comment anchors of the threads `keepsThread` keeps
 * (DOCE-COMMENTS-2.45), and the identities a copy clears cleared (`clearCopiedIdentity`). The slice
 * keeps its open depths as far as the surviving edge nodes allow.
 */
export function copyPastedSlice(slice: Slice, keeps: PastedKeeps = {}): Slice {
  const rules = {
    kept: keeps.kept ?? new Set<string>(),
    keepsThread: keeps.keepsThread ?? (() => false),
  };
  const content = copyFragment(slice.content, rules);
  if (content === slice.content) return clearCopiedIdentity(slice);
  if (!content.size) return Slice.empty;
  const edges = Slice.maxOpen(content);
  return clearCopiedIdentity(
    new Slice(
      content,
      Math.min(slice.openStart, edges.openStart),
      Math.min(slice.openEnd, edges.openEnd),
    ),
  );
}

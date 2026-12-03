// A writer's change to their own text that another writer's change reached first: withdrawing text
// of their own pending insertion while another writer suggests deleting or reformatting it, or
// deleting their own text while another writer accepts it. The writer's editor neither withdraws
// text that holds another writer's suggestion nor deletes accepted text outright, so the change was
// made before the other reached it; the room answers it as a conflict, never as a change outside
// the writer's rights (DOCE-COLLAB-7.4).

import type { Mark, Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { decideSuggestions } from '../engine/suggestion-decisions.js';
import { checkDocumentChange, type ContentGuardOptions } from './guard-content.js';
import { citedFootnotes, settleRejectedFootnotes } from './guard-footnotes.js';
import { readGuardProposals } from './guard-proposals.js';

const isOwn = (mark: Mark, name: string, actor: string | null) =>
  actor !== null && mark.type.name === name && mark.attrs.dataAuthor === actor;

// Whether each of the suggestions marks only text of the writer's own pending insertion.
function marksOnlyOwnInsertions(before: Node, ids: ReadonlySet<string>, actor: string | null) {
  const found = new Set<string>();
  let own = true;
  before.descendants((node) => {
    if (!node.isInline) return true;
    const marks = node.marks.filter((mark) => ids.has(String(mark.attrs.dataId)));
    for (const mark of marks) found.add(String(mark.attrs.dataId));
    if (marks.length > 0 && !node.marks.some((mark) => isOwn(mark, 'insertion', actor)))
      own = false;
    return false;
  });
  return own && found.size === ids.size;
}

// Whether a change takes away other writers' suggestions that mark only the writer's own pending
// text, and is one the writer may make on the content with those suggestions rejected.
function withdrawsOwnSuggestedText(options: ContentGuardOptions): boolean {
  const { before, after, actor } = options;
  const next = readGuardProposals(after);
  const ids = new Set(
    readGuardProposals(before)
      .list.filter((each) => each.author !== actor && !next.byId.has(each.id))
      .map((each) => each.id),
  );
  if (ids.size === 0 || !marksOnlyOwnInsertions(before, ids, actor)) return false;
  const tr = EditorState.create({ doc: before }).tr;
  const cited = citedFootnotes(tr);
  decideSuggestions(tr, 'reject', { ids });
  settleRejectedFootnotes(tr, cited);
  return checkDocumentChange({ ...options, before: tr.doc });
}

// Whether a change only deletes one run of text inside a block, all of it the writer's own accepted
// text: carrying their contributor mark and no suggestion.
function deletesOwnAcceptedText({ before, after, actor }: ContentGuardOptions): boolean {
  const start = before.content.findDiffStart(after.content);
  const end = before.content.findDiffEnd(after.content);
  if (start === null || !end) return false;
  // Where the two ends overlap, as deleting one of two like letters does, the run ends further on.
  const to = end.a + Math.max(0, start - end.b);
  if (end.b > start || to <= start) return false;
  const $from = before.resolve(start);
  if (!$from.parent.isTextblock || $from.parent !== before.resolve(to).parent) return false;
  let own = true;
  before.nodesBetween(start, to, (node) => {
    if (!node.isInline) return true;
    own &&=
      node.isText &&
      node.marks.some((mark) => isOwn(mark, 'contributor', actor)) &&
      !node.marks.some((mark) => mark.attrs.dataId !== undefined);
    return false;
  });
  return own;
}

/**
 * Whether a change the guard refuses on its content only withdraws or deletes the writer's own text
 * that another writer's change reached first: a suggestion over it, or its acceptance.
 */
export function withdrawsOwnTextMeanwhile(options: ContentGuardOptions): boolean {
  return withdrawsOwnSuggestedText(options) || deletesOwnAcceptedText(options);
}

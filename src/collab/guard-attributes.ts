import type { Node } from 'prosemirror-model';
import { blockFormatOf, type BlockFormatRecord } from '../engine/suggested-formatting.js';
import { identityAttributesOf } from '../model/schema/element-attributes.js';
import type { GuardPermissions } from './guard-comments.js';

function formatting(node: Node): string {
  const identity = new Set(identityAttributesOf(node.type).map((attribute) => attribute.name));
  return JSON.stringify({
    type: node.type.name,
    attrs: Object.fromEntries(
      Object.entries(node.attrs).filter(
        ([name]) =>
          !identity.has(name) &&
          !['orphanedListContinuation', 'continuationPlaceholder'].includes(name),
      ),
    ),
  });
}

function recorded(node: Node, record: BlockFormatRecord): string | null {
  const type = node.type.schema.nodes[record.type];
  return type ? formatting(type.create(record.attrs)) : null;
}

/** Who changes a block, and what they may do. */
interface NodeOptions {
  actor: string | null;
  permissions: GuardPermissions;
  /**
   * Whether the content before the change holds every suggestion part a block carries, for a
   * writer who may change other writers' suggestions (`holdsSuggestedBlock`, DOCE-COLLAB-7.2).
   */
  held?: ((node: Node) => boolean) | undefined;
}

function hasOwnNodeMarkers(node: Node, actor: string | null): boolean {
  if (
    node.attrs.suggestionSplitKind === 'insertion' &&
    (actor === null || node.attrs.dataAuthor !== actor)
  )
    return false;
  const format = blockFormatOf(node);
  return !format || (actor !== null && format.author === actor);
}

/**
 * Suggested inserted blocks always retain their authenticated proposer, or, from a writer who may
 * change other writers' suggestions, carry parts of suggestions the content already holds.
 */
export function canInsertGuardNode(
  node: Node,
  actor: string | null,
  held?: (node: Node) => boolean,
): boolean {
  const kept = (each: Node) => hasOwnNodeMarkers(each, actor) || Boolean(held?.(each));
  let own = kept(node);
  node.descendants((child) => {
    if (!kept(child)) own = false;
    return own;
  });
  return own;
}

function hasChangedInsertion(before: Node, after: Node): boolean {
  return (
    after.attrs.suggestionSplitKind === 'insertion' &&
    (before.attrs.suggestionSplitKind !== 'insertion' ||
      before.attrs.suggestionSplitId !== after.attrs.suggestionSplitId ||
      before.attrs.dataAuthor !== after.attrs.dataAuthor)
  );
}

function canProposeFormat(author: string | null, options: NodeOptions): boolean {
  return (
    options.permissions.suggest &&
    (options.permissions.manageProposals === true || author === options.actor)
  );
}

function canChangeNodeMarkers(before: Node, after: Node, options: NodeOptions): boolean {
  if (options.permissions.manageProposals) return true;
  const held = Boolean(options.held?.(after));
  if (hasChangedInsertion(before, after) && !hasOwnNodeMarkers(after, options.actor) && !held)
    return false;
  const previous = blockFormatOf(before);
  const next = blockFormatOf(after);
  if (!next || JSON.stringify(previous) === JSON.stringify(next)) return true;
  // Another writer's record stays theirs: it is decided, never rewritten (DOCE-SUGGESTIONS-4.6),
  // though it may move to another block as it is.
  if (previous && previous.author !== options.actor) return held;
  return (options.actor !== null && next.author === options.actor) || held;
}

/** A decision restores or keeps recorded formatting without granting unrelated attribute edits. */
export function canChangeGuardAttributes(before: Node, after: Node, options: NodeOptions): boolean {
  if (!canChangeNodeMarkers(before, after, options)) return false;
  if (options.permissions.edit || formatting(before) === formatting(after)) return true;
  const previous = blockFormatOf(before);
  const next = blockFormatOf(after);
  if (next && canProposeFormat(next.author, options)) {
    return previous
      ? recorded(before, previous) === recorded(after, next)
      : formatting(before) === recorded(after, next);
  }
  const mayWithdraw = options.permissions.suggest && previous?.author === options.actor;
  return (
    previous !== null &&
    next === null &&
    (options.permissions.decide || mayWithdraw) &&
    formatting(after) === recorded(before, previous)
  );
}

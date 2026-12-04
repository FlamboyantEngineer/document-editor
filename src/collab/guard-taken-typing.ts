// Text a writer typed beside their own earlier text while another writer's change took that text
// away, or took its insertion mark off, as typing in one's own pending insertion while it is
// rejected or accepted does, or typed inside text another writer suggested deleting meanwhile: the
// room answers it as a conflict, never as a change outside the writer's rights (DOCE-COLLAB-7.4).

import {
  ContentFormat,
  ContentString,
  type IdSet,
  Item,
  iterateStructsByIdSet,
  type Transaction,
} from '@y/y';
import { typesUnderUnseenDeletion } from './inherited-deletions.js';

const isFormat = (item: Item) => item.content instanceof ContentFormat;

// Text the writer's client wrote before the change, which the room still holds.
const isOwnKeptText = (item: Item, inserted: IdSet) =>
  !item.deleted &&
  item.content instanceof ContentString &&
  !inserted.hasId(item.id) &&
  inserted.clients.has(item.id.client);

// The nearest item beside one, past the formats the change itself inserted and past text the
// writer's client wrote before, as the rest of an insertion one types inside.
function besideOf(item: Item, side: 'left' | 'right', inserted: IdSet): Item | null {
  let next = item[side];
  while (next && (isFormat(next) ? inserted.hasId(next.id) : isOwnKeptText(next, inserted)))
    next = next[side];
  return next;
}

// Whether an item sits beside text or a format the same writer's client inserted and another change
// deleted before this one, or after the change's own text there. A rejection deletes the writer's
// text; an acceptance keeps it but deletes the formats that marked it as their insertion. A room may
// have dropped what the deleted text or format was, but keeps which client wrote it.
function besideOwnDeleted(item: Item, transaction: Transaction): boolean {
  const { insertSet, deleteSet } = transaction;
  const ownGone = (other: Item | null) =>
    other !== null &&
    other.deleted &&
    !deleteSet.hasId(other.id) &&
    insertSet.clients.has(other.id.client);
  const left = besideOf(item, 'left', insertSet);
  const typed = left !== null && !isFormat(left) && insertSet.hasId(left.id);
  return ownGone(left) || typed || ownGone(besideOf(item, 'right', insertSet));
}

// Whether a change only types text beside the writer's own earlier text that another writer's
// change has taken away, or taken its insertion mark off, meanwhile, as typing in one's own pending
// insertion while it is rejected or accepted does.
function typesBesideOwnTakenText(transaction: Transaction): boolean {
  let typed = false;
  let only = true;
  iterateStructsByIdSet(transaction, transaction.insertSet, (struct) => {
    if (!only) return;
    if (!(struct instanceof Item)) return void (only = false);
    if (isFormat(struct)) return;
    only = struct.content instanceof ContentString && besideOwnDeleted(struct, transaction);
    typed ||= only;
  });
  iterateStructsByIdSet(transaction, transaction.deleteSet, (struct) => {
    if (struct instanceof Item && !isFormat(struct)) only = false;
  });
  return typed && only;
}

// Whether a change only inserts text and formats, and deletes nothing but formats and what the
// shared texts it types into held, as typing over a selection does. A room may have dropped what
// the deleted items were, but keeps the text that held them.
function onlyTypes(transaction: Transaction): boolean {
  let only = true;
  const typed = new Set<unknown>();
  iterateStructsByIdSet(transaction, transaction.insertSet, (struct) => {
    only &&=
      struct instanceof Item && (isFormat(struct) || struct.content instanceof ContentString);
    if (struct instanceof Item && struct.content instanceof ContentString) typed.add(struct.parent);
  });
  iterateStructsByIdSet(transaction, transaction.deleteSet, (struct) => {
    only &&= struct instanceof Item && (isFormat(struct) || typed.has(struct.parent));
  });
  return only;
}

// Whether a change only types text, over a selection too, some of it inside a deletion another
// writer suggested that the change's markers do not carry: the shared text carries the deletion to
// it from that writer's markers, so the room reads it as the change laying another writer's
// deletion over text it typed.
function typesInsideUnseenDeletion(transaction: Transaction): boolean {
  return onlyTypes(transaction) && typesUnderUnseenDeletion(transaction);
}

/**
 * Whether a change only types text that no longer merges with what another writer's change did
 * meanwhile: beside the writer's own text that change took away or accepted, or inside a deletion
 * it suggested. An honest change, which the room answers as a conflict, never as a change outside
 * the writer's rights (DOCE-COLLAB-7.4).
 */
export function typesWithoutMerging(transaction: Transaction): boolean {
  return typesBesideOwnTakenText(transaction) || typesInsideUnseenDeletion(transaction);
}

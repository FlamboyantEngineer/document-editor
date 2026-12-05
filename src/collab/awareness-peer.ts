// How a peer's awareness state reads: the person it names and the cursor it publishes. Any
// participant writes these states, so each value is checked before an editor draws it.

import { isCssColor } from '../model/schema/css-color.js';
import { type Fields, isFields, isString } from '../utils/value-guards.js';
import type { Writable } from '../utils/writable.js';
import type { PresenceUser } from './awareness.js';

type PeerCursor = Readonly<Record<'anchor' | 'head', Fields | null> & { body: boolean }>;

// A picture's address a reader's browser may load: over http(s), or an image given inline.
const pictureAddress = /^(?:https?:\/\/|data:image\/)/i;

// An email address as a card shows it: one line of plain text.
const emailAddress = /^[^\s@]{1,128}@[^\s@]{1,253}$/;

// The person an awareness state names. Any participant writes it, so a colour is kept only when
// it is a plain colour, which the carets write into a style, and a picture only by such an address.
export function userOf({ id, name, avatar, color, email }: Fields): PresenceUser | null {
  if (!isString(id) || !isString(name)) return null;
  const presenceUser: Writable<PresenceUser> = { id, name };
  if (isString(avatar) && pictureAddress.test(avatar)) presenceUser.avatar = avatar;
  if (isCssColor(color)) presenceUser.color = color;
  if (isString(email) && emailAddress.test(email)) presenceUser.email = email;
  return presenceUser;
}

export function authenticatedUser(
  state: Fields,
  presentation: PresenceUser | null,
): PresenceUser | null {
  if (!Object.hasOwn(state, 'actor')) return presentation;
  const actor = state.actor;
  if (!isFields(actor)) return null;
  const { id, name } = actor;
  if (!isString(id) || !id) return null;
  return { ...presentation, id, name: isString(name) ? name : id };
}

// The cursor a peer published; none for a value that is not a cursor's record.
export function cursorIn({ cursor }: Fields): PeerCursor | null {
  if (!isFields(cursor)) return null;
  const { anchor, head } = cursor;
  return {
    anchor: isFields(anchor) ? anchor : null,
    head: isFields(head) ? head : null,
    body: cursor.body === true,
  };
}

export function peerSelection(
  cursor: PeerCursor | null,
  at: (json: Fields | null) => number | null,
) {
  const head = cursor ? at(cursor.head) : null;
  if (cursor?.body === true) return { head, anchor: head, bodySelection: true };
  const anchor = cursor && head !== null ? (at(cursor.anchor) ?? head) : null;
  return { head, anchor };
}

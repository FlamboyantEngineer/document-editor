// Which key presses in the document something took. ProseMirror prevents the default of every
// Escape and Enter that reaches it (its own `captureKeyDown`), taken or not, so `defaultPrevented`
// cannot tell the chrome around the document whether an Escape there closed a typed menu or an
// inline completion, or was left over for it, as for the find bar. What takes such a key says so.

const taken = new WeakSet<Event>();

/** Notes that a key press was taken; true, for a key handler to return. */
export function takeKey(event: Event): true {
  taken.add(event);
  return true;
}

/** Whether something in or around the document took a key press. */
export function isKeyTaken(event: Event): boolean {
  return taken.has(event);
}

// The key events ProseMirror makes up: when it reads an Enter or a Backspace from a change of the
// page's text, as a phone's keyboard makes, it asks the key handlers with an event of its own
// making (`keyEvent` in prosemirror-view's input handling).

/** ProseMirror's made-up key event: an `Event` with a key, a code and a key code, no modifiers. */
export function madeUpKeyEvent(keyCode: number, key: string): KeyboardEvent {
  const event = new Event('keydown', { bubbles: true, cancelable: true });
  Object.assign(event, { keyCode, key, code: key });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the event ProseMirror hands to handlers typed for a KeyboardEvent, which it is not: what the tests check
  return event as KeyboardEvent;
}

/** ProseMirror's made-up Enter and Backspace. */
export const madeUpEnter = () => madeUpKeyEvent(13, 'Enter');
export const madeUpBackspace = () => madeUpKeyEvent(8, 'Backspace');

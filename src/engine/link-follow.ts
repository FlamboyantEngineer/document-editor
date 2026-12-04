// The one rule every kind of link in the document follows (DOCE-EDITOR-3.10): a link to an address,
// a reference to its target, a list of contents' entry and an abbreviation to its entry. In a read
// document a click follows it; in an edited one a click places the caret, and a Ctrl or Cmd click
// follows it. A Shift or Alt click, which extends or adjusts the selection, never does.

/** Whether a click follows the link it landed on, in a document edited or read. */
export function followsLink(view: { readonly editable: boolean }, event: MouseEvent): boolean {
  if (event.button !== 0 || event.shiftKey || event.altKey) return false;
  return !view.editable || event.ctrlKey || event.metaKey;
}

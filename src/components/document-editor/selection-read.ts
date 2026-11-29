// Hides the pages' document element from the selection React saves before each commit
// (DOCE-EDITOR-1.10). React saves the focused element's selection so it can put it back should the
// commit move focus, and for an element whose `contentEditable` property reads 'true' it finds the
// selection's offsets by walking every node under it, to the end: on 300 pages about 10,500 nodes,
// 0.75 ms each commit, in every React root of the page. An own property reading 'inherit' makes
// React take the element for one without a selection to save. The attribute is untouched, so the
// editing, `isContentEditable` and the accessibility tree stay as they are, and ProseMirror reads
// the property only on the nodes under the element, where it compares it with 'false'.

const PROPERTY = 'contentEditable';

/** Hides `element` from React's selection read until the returned function is called. */
export function hideFromSelectionRead(element: HTMLElement): () => void {
  const inherited = Object.getOwnPropertyDescriptor(HTMLElement.prototype, PROPERTY);
  Object.defineProperty(element, PROPERTY, {
    configurable: true,
    get: () => 'inherit',
    // A write still reaches the element, through the property it would have set.
    set(value: string) {
      inherited?.set?.call(element, value);
    },
  });
  return () => {
    Reflect.deleteProperty(element, PROPERTY);
  };
}

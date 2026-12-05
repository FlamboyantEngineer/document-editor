// Elements a test builds in the page: made, appended to their parent, and given back to work on.

/** Appends a new element of `tag` to `parent` and returns it. */
export function appendElement<Tag extends keyof HTMLElementTagNameMap>(
  parent: ParentNode,
  tag: Tag,
): HTMLElementTagNameMap[Tag] {
  const element = document.createElement(tag);
  parent.append(element);
  return element;
}

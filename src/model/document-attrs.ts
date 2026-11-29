import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Transform } from 'prosemirror-transform';

/** Copies a document's root attributes with steps that preserve every content position. */
export function copyDocumentAttrs(tr: Transform, target: ProseMirrorNode): void {
  const { attrs } = tr.doc;
  if (attrs === target.attrs) return;
  for (const [name, value] of Object.entries(target.attrs)) {
    if (attrs[name] !== value) tr.setDocAttribute(name, value);
  }
}

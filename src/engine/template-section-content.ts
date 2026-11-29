// A template section's starting blocks and the footnote entries they cite.

import { Fragment, type Node as ProseMirrorNode } from 'prosemirror-model';
import type { TemplateSection } from '../model/format/template-format.js';
import {
  readTemplateParts,
  type TemplateContentOptions,
} from '../model/templates/template-content.js';
import { listFootnotes } from './footnote-model.js';

// Reserve the notes that survive insertion or replacement. In the section being restored the
// template owns the content, while its existing script output is carried over by template sync.
function* reservedIds(doc: ProseMirrorNode, replaced?: ProseMirrorNode) {
  for (const section of doc.children) {
    if (section !== replaced) yield* listFootnotes(section).keys();
    else {
      const retained = new Set<string>();
      section.descendants((node) => {
        if (node.type.name !== 'script_block') return true;
        for (const id of listFootnotes(node).keys()) retained.add(id);
        return false;
      });
      yield* retained;
    }
  }
}

/** Reads template blocks and their notes with ids free in the receiving document. */
export function startingContent(
  doc: ProseMirrorNode,
  section: TemplateSection | null,
  options: TemplateContentOptions & { replaced?: ProseMirrorNode } = {},
) {
  const schema = doc.type.schema;
  const { blocks, footnotes } = readTemplateParts(section?.content ?? [], schema, {
    ...options,
    reservedIds: reservedIds(doc, options.replaced),
  });
  const content = blocks.length
    ? Fragment.from(blocks)
    : Fragment.from(schema.nodes.paragraph?.createAndFill());
  return { content, footnotes: Fragment.from(footnotes) };
}

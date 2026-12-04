// The caption labels a document shows that CSS counters would draw. A page out of view is not drawn
// (`content-visibility: auto`), so a counter there counts nothing; the engine counts them instead,
// from the document and its template, and lays them out and draws them as text
// (DOCE-PAGINATION-10.7). Footnote numbers come from the pages' node numbers, heading and paragraph
// numbers from the text layout engine's own numbering.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { ContentsKind } from '../../model/contents/contents-kinds.js';
import { catalogDocument } from '../../model/contents/document-catalog.js';
import type { TemplateFile } from '../../model/format/template-format.js';
import { repeatedCaptionOf } from '../../model/pagination/held-split.js';
import { captionNodeOf } from '../../model/schema/caption-content.js';
import { isString } from '../../utils/value-guards.js';

/** The caption labels of one document, by node. */
interface CaptionNumbers {
  /**
   * A caption's label and the ` - ` after it, as the label line draws it, the label alone for a
   * caption without text, or linked code's own; none when it shows none. A caption numbered as
   * another, such as one typed in, is labelled with the other's number and its own text, `shown`.
   */
  labelOf: (caption: ProseMirrorNode, shown?: ProseMirrorNode) => string | undefined;
  /** A caption's label without the separator, which its text decides; none when it shows none. */
  numberOf(caption: ProseMirrorNode): string | undefined;
  /** Every caption's label, in the document's order, as one key. */
  readonly labelsKey: string;
}

// What a caption label adds after its number (`::before { content: … ' - ' }`).
const LABEL_SEPARATOR = ' - ';

// Every captioned object, whether its caption shows or not; one that shows none gets no label.
const CAPTIONED = {
  figures: { nodes: ['figure'] },
  tables: { nodes: ['table'] },
  code: { nodes: ['code_block', 'linked_code_block'] },
} satisfies Readonly<Record<string, ContentsKind>>;

// Whether a caption shows text after its label: the separator belongs to the text, so a caption
// without any shows its label alone (DOCE-PAGINATION-10.7). Linked code's caption is its source's
// name; a later part's caption shows the text of the caption it repeats.
function hasText(caption: ProseMirrorNode): boolean {
  if (caption.type.name === 'linked_code_block') return true;
  const continued: unknown = caption.attrs.continuedText;
  if (isString(continued)) return continued.trim() !== '';
  const repeated = repeatedCaptionOf(caption);
  // A part's caption repeats the one before it, itself perhaps a part's: what the first shows.
  if (repeated && repeated !== caption) return hasText(repeated);
  return caption.textContent.trim() !== '';
}

function captionLabels(doc: ProseMirrorNode, template: TemplateFile) {
  const labels = new Map<ProseMirrorNode, string>();
  const catalog = catalogDocument(doc, template, CAPTIONED);
  for (const entry of Object.values(catalog).flat()) {
    const $pos = doc.resolve(entry.pos);
    const object = $pos.nodeAfter;
    if (!object || object.attrs.captionEnabled === false || !entry.number) continue;
    // Linked code draws its caption from its address: its label goes with the node itself.
    const caption =
      object.type.name === 'linked_code_block' ? object : captionNodeOf(object, $pos.parent);
    if (caption) labels.set(caption, entry.number);
  }
  return labels;
}

/**
 * The caption labels of a document under its template, each section by its own scope. Repeated
 * captions can be found by element id when editing a header row gives its copies different node
 * identities.
 */
export function captionNumbers(doc: ProseMirrorNode, template: TemplateFile): CaptionNumbers {
  // The pages' numbering and the engine's each ask for a document's labels as it changes: the
  // catalog walks the whole document, so it is walked once for each document and template.
  const kept = keptNumbers.get(doc);
  if (kept?.template === template) return kept.numbers;
  const numbers = numbersOf(doc, template);
  keptNumbers.set(doc, { template, numbers });
  return numbers;
}

const keptNumbers = new WeakMap<
  ProseMirrorNode,
  { readonly template: TemplateFile; readonly numbers: CaptionNumbers }
>();

function numbersOf(doc: ProseMirrorNode, template: TemplateFile): CaptionNumbers {
  const labels = captionLabels(doc, template);
  const ids = new Map<string, string>();
  for (const [caption, label] of labels) {
    const id: unknown = caption.attrs.dataId;
    if (isString(id) && id) ids.set(id, label);
  }
  const numberOf = (caption: ProseMirrorNode): string | undefined => {
    const label = labels.get(caption);
    if (label !== undefined) return label;
    const id: unknown = caption.attrs.dataId;
    if (isString(id) && ids.has(id)) return ids.get(id);
    // A later part's caption, made again by a split after an edit, shows the label of the
    // caption it repeats.
    const repeated = repeatedCaptionOf(caption);
    return repeated ? numberOf(repeated) : undefined;
  };
  const labelled = (number: string, caption: ProseMirrorNode) =>
    number + (hasText(caption) ? LABEL_SEPARATOR : '');
  return {
    labelOf(caption, shown = caption) {
      const number = numberOf(caption);
      return number === undefined ? undefined : labelled(number, shown);
    },
    numberOf,
    labelsKey: [...labels].map(([caption, number]) => labelled(number, caption)).join('|'),
  };
}

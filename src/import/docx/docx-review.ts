// Tracked changes beyond inserted and deleted text: deleted paragraph marks, inserted and deleted
// table rows, and formatting changes. Accepted (the default review), a deleted paragraph mark joins
// its paragraph to the next, a deleted row goes and the rest stays as it is now. Kept, what the
// stored format cannot hold as a suggestion is applied with a `review-change-applied` warning per
// kind: a paragraph mark's change and a formatting change as accepted, and a row's change as a
// suggestion on the row's text, the row itself staying.

import type { StoredMark, StoredNode } from '../../model/format/document-format.js';
import { withMark } from '../stored-inline.js';
import { childElement, childElements, findElements, type XmlElement } from '../xml-read.js';
import type { DocxReading } from './docx-inline.js';

type Review = Pick<DocxReading, 'warnings' | 'keepsReview' | 'changeMark'>;

// The change a paragraph's mark or a row carries in its properties, if any.
function changeOf(
  properties: XmlElement | null,
): { kind: 'insertion' | 'deletion'; element: XmlElement } | null {
  const deleted = childElement(properties, 'w:del');
  if (deleted) return { kind: 'deletion', element: deleted };
  const inserted = childElement(properties, 'w:ins');
  return inserted ? { kind: 'insertion', element: inserted } : null;
}

const markChange = (paragraph: XmlElement) =>
  changeOf(childElement(childElement(paragraph, 'w:pPr'), 'w:rPr'));

// Reports a tracked change the reading applied: left out of the review history when it is
// accepted, applied with a warning naming its kind when it is kept.
function applied(review: Review, kind: string): void {
  if (review.keepsReview) review.warnings.add('review-change-applied', kind);
  else review.warnings.add('review-left-out', 'tracked change');
}

/**
 * Block elements with each paragraph whose mark is deleted joined to the paragraph after it, its
 * content before the next one's under the next one's properties, as Word shows the change
 * accepted; a paragraph ending a section, or with no paragraph after it, stays.
 */
export function joinDeletedMarks(elements: readonly XmlElement[], review: Review): XmlElement[] {
  const out: XmlElement[] = [];
  // The paragraphs whose mark is deleted, waiting for the paragraph they join.
  let pending: XmlElement[] = [];
  for (const element of elements) {
    const change = element.name === 'w:p' ? markChange(element) : null;
    if (change) applied(review, 'paragraph mark');
    const properties = childElement(element, 'w:pPr');
    if (change?.kind === 'deletion' && !childElement(properties, 'w:sectPr')) {
      pending.push(element);
      continue;
    }
    if (element.name !== 'w:p' || !pending.length) {
      out.push(...pending, element);
      pending = [];
      continue;
    }
    const content = [...pending, element].flatMap((each) =>
      childElements(each).filter((child) => child.name !== 'w:pPr'),
    );
    out.push({ ...element, children: [...(properties ? [properties] : []), ...content] });
    pending = [];
  }
  return [...out, ...pending];
}

/**
 * Whether a row is read, and the suggestion mark its cells' content takes: a row deleted by an
 * accepted review is left out; a row inserted or deleted under a kept review is kept with its
 * change as a suggestion on its text.
 */
export function rowChange(
  tr: XmlElement,
  review: Review,
): { read: boolean; mark: StoredMark | null } {
  const change = changeOf(childElement(tr, 'w:trPr'));
  if (!change) return { read: true, mark: null };
  applied(review, 'table row');
  if (!review.keepsReview) return { read: change.kind === 'insertion', mark: null };
  return { read: true, mark: review.changeMark(change.kind, change.element) };
}

// Inline nodes that carry suggestion marks as text does.
const INLINE_OBJECTS = new Set(['lineBreak', 'image', 'math', 'footnote', 'variable', 'mention']);

/** Nodes with a suggestion mark on their text and inline objects, at any depth. */
export function withChange(nodes: readonly StoredNode[], mark: StoredMark): StoredNode[] {
  return nodes.map((node) => {
    if (node.type === 'text' || INLINE_OBJECTS.has(node.type))
      return { ...node, marks: withMark(node.marks ?? [], mark) };
    return node.content ? { ...node, content: withChange(node.content, mark) } : node;
  });
}

// The changes of formatting a paragraph's or a table's own properties record: a paragraph's and
// its runs', or a table's, its rows' and its cells' (whose paragraphs report their own).
function formatChanges(element: XmlElement): number {
  const count = (parent: XmlElement | null, properties: string, change: string) =>
    childElements(childElement(parent, properties), change).length;
  if (element.name === 'w:p') {
    const runs = findElements(element, 'w:rPr').filter((rPr) => childElement(rPr, 'w:rPrChange'));
    return count(element, 'w:pPr', 'w:pPrChange') + runs.length;
  }
  return findElements(element, 'w:tr').reduce(
    (sum, tr) =>
      sum +
      count(tr, 'w:trPr', 'w:trPrChange') +
      childElements(tr, 'w:tc').reduce(
        (cells, tc) => cells + count(tc, 'w:tcPr', 'w:tcPrChange'),
        0,
      ),
    count(element, 'w:tblPr', 'w:tblPrChange'),
  );
}

/** Reports each formatting change a paragraph or table records, which the reading takes as it is now. */
export function reportFormatChanges(element: XmlElement, review: Review): void {
  for (let index = formatChanges(element); index > 0; index -= 1) applied(review, 'formatting');
}

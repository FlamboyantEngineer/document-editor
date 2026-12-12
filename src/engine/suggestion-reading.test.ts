import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { parseMarkup } from '../../test/document-markup.js';
import { markedSuggestionReading, suggestionReading } from './suggestion-reading.js';

const doc = parseMarkup(
  '<p>Keep <del data-id="s1">old </del><ins data-id="s2">new </ins>end</p>' +
    '<p><ins data-id="s3">Whole</ins></p>',
);

const textOf = (reading: Node) => reading.textBetween(0, reading.content.size, '|');

// Each run of inline text in a reading with the suggestion marks on it.
function runs(reading: Node) {
  const found: string[] = [];
  reading.descendants((node) => {
    if (!node.isText) return true;
    const marks = node.marks.map((mark) => mark.type.name).filter((name) => name !== 'textStyle');
    found.push(`${marks.join('+') || 'plain'}:${node.text ?? ''}`);
    return false;
  });
  return found;
}

describe('DOCE-PAGINATION-11.12 DOCE-EDITOR-6.5 the reading pages lay out', () => {
  it('keeps the shown suggestions marked and puts the removed text back marked, mapping exactly', () => {
    const final = markedSuggestionReading(doc, 'final');
    expect(textOf(suggestionReading(doc, 'final').doc)).toBe('Keep new end|Whole');
    expect(runs(final.doc)).toEqual([
      'plain:Keep ',
      'deletion:old ',
      'insertion:new ',
      'plain:end',
      'insertion:Whole',
    ]);
    const end = doc.textContent.indexOf('end');
    const at = final.mapping.map(1 + end);
    expect(final.doc.textBetween(at, at + 3)).toBe('end');
    expect(markedSuggestionReading(doc, 'final')).toBe(final);
  });
  it('marks the deletions again in the rejected reading and puts the insertions back marked', () => {
    const original = markedSuggestionReading(doc, 'original');
    expect(textOf(suggestionReading(doc, 'original').doc)).toBe('Keep old end|');
    expect(runs(original.doc)).toEqual([
      'plain:Keep ',
      'deletion:old ',
      'insertion:new ',
      'plain:end',
      'insertion:Whole',
    ]);
  });
  it('is the document itself in all markup', () => {
    expect(markedSuggestionReading(doc, 'all').doc).toBe(doc);
  });
});

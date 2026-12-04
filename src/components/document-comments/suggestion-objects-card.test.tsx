import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Harness, text } from '../../../test/comment-fixtures.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { createMemoryHost } from '../../host/index.js';
import type { StoredNode } from '../../model/index.js';

installEditorDom();

const host = () => createMemoryHost({ person: { id: 'ada', name: 'Ada Lovelace' } });
const marks = (type: 'insertion' | 'deletion', id: string) => [
  { type, attrs: { id, author: 'ada' } },
];

// The margin's suggestion cards, each as its text.
async function cardTexts(): Promise<string[]> {
  const margin = screen.getByRole('list', { name: 'Comments' });
  const groups = await within(margin).findAllByRole('group', { name: 'Suggestion' });
  return groups.map((group) => {
    const post = group.querySelector('.de-document-comments__change, [data-slot="change"]');
    return (post ?? group).textContent.replaceAll(/\s+/g, ' ').trim();
  });
}

describe('The card of a suggestion without text', () => {
  it('DOCE-COMMENTS-2.48 names the footnote, picture or equation a suggestion deletes or adds, with the text it shows', async () => {
    const content: readonly StoredNode[] = [
      text('A note'),
      {
        type: 'footnote',
        attrs: { id: 'n1' },
        content: [text('The note text.')],
        marks: marks('deletion', 'd1'),
      },
      text(' and '),
      {
        type: 'image',
        attrs: { src: 'a.png', alt: 'A chart', width: 10, height: 10 },
        marks: marks('insertion', 'i1'),
      },
      text(' then '),
      { type: 'math', attrs: { source: 'x^2' }, marks: marks('insertion', 'i2') },
    ];
    render(<Harness host={host()} content={content} />);
    const cards = await cardTexts();
    expect(cards).toHaveLength(3);
    expect(cards[0]).toContain('Delete footnote');
    expect(cards[0]).toContain('The note text.');
    expect(cards[1]).toContain('Add picture');
    expect(cards[1]).toContain('A chart');
    expect(cards[2]).toContain('Add equation');
    expect(cards[2]).toContain('x^2');
    for (const card of cards) expect(card).not.toMatch(/: Add$|Ada Lovelace Add$/);
  });
});

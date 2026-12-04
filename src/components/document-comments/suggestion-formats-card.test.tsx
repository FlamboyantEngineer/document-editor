import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Harness, text } from '../../../test/comment-fixtures.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { createMemoryHost } from '../../host/index.js';
import type { StoredNode } from '../../model/index.js';

installEditorDom();

const host = () => createMemoryHost({ person: { id: 'ada', name: 'Ada Lovelace' } });
const change = (id: string, author: string, fields: Record<string, unknown>) => ({
  type: 'formatChange',
  attrs: { id, author, ...fields },
});

// The margin's suggestion cards, each as its text.
async function cardTexts(): Promise<string[]> {
  const margin = screen.getByRole('list', { name: 'Comments' });
  const groups = await within(margin).findAllByRole('group', { name: 'Suggestion' });
  return groups.map((group) => group.textContent.replaceAll(/\s+/g, ' ').trim());
}

describe('The card of a formatting suggestion', () => {
  it('DOCE-COMMENTS-2.49 names what each writer’s formatting suggestion changes on the same word', async () => {
    const word: StoredNode = {
      type: 'text',
      text: 'blue',
      marks: [
        { type: 'italic' },
        change('f1', 'grace', { before: [], changed: ['bold'] }),
        change('f2', 'ada', {
          before: [{ type: 'bold' }],
          changed: ['bold', 'italic'],
          over: ['f1'],
        }),
      ],
    } as StoredNode;
    render(<Harness host={host()} content={[text('The sky is '), word, text(' today.')]} />);
    const cards = await cardTexts();
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatch(/Someone\s*Bold$/);
    expect(cards[1]).toMatch(/Ada Lovelace\s*Remove bold, italic$/);
  });
});

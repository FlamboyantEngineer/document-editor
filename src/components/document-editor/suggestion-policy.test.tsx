import { act, render } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it } from 'vitest';
import { Harness, host, seen } from '../../../test/comment-fixtures.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { listSuggestions } from '../../engine/suggestion-decisions.js';
import type { DocumentEditorHandle } from './editor-handle.js';
import { editorSuggestionPolicy, suggestionAuthor } from './suggestion-policy.js';

installEditorDom();

// Ada, the reader the comment fixtures' host knows.
const { identity } = host();

describe('suggestionAuthor', () => {
  it('DOCE-SUGGESTIONS-1.10 is the editor’s author, else the reader the comments know', () => {
    expect(suggestionAuthor({ author: 'grace', comments: { identity } })).toBe('grace');
    expect(suggestionAuthor({ comments: { identity } })).toBe('ada');
    expect(suggestionAuthor({})).toBeNull();
    expect(editorSuggestionPolicy({ comments: { identity } }).me).toBe('ada');
  });

  it('DOCE-SUGGESTIONS-1.10 attributes a suggestion to the comments’ reader when the editor names no author', () => {
    const handle = createRef<DocumentEditorHandle>();
    render(<Harness host={host()} suggesting handleRef={handle} />);
    act(() => {
      handle.current?.run((state, dispatch) => {
        let at = 0;
        state.doc.descendants((node, pos) => {
          if (node.isText && node.text === 'Alpha ') at = pos;
        });
        dispatch?.(state.tr.insertText('Zeta ', at));
        return true;
      });
    });
    const added = seen.state ? listSuggestions(seen.state.doc) : [];
    expect(added.find((each) => each.inserted === 'Zeta ')).toMatchObject({ author: 'ada' });
  });
});

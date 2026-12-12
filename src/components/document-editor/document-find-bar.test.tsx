import { act, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { EditorState, TextSelection } from 'prosemirror-state';
import { createRef, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { createEditLock } from '../../engine/edit-lock.js';
import { createDocumentEditing, setSearch } from '../../engine/index.js';
import { searchState } from '../../engine/search.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor } from './document-editor.js';
import type { DocumentFindMode } from './document-find-bar.js';
import type { DocumentEditorHandle } from './editor-handle.js';

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'article' };

const initial = () =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello there' }] }],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: createDocumentEditing(documentSchema),
  });

function Harness({
  handleRef,
  find = 'bar',
  lockSecond = false,
}: {
  handleRef?: React.Ref<DocumentEditorHandle>;
  find?: DocumentFindMode;
  lockSecond?: boolean;
}) {
  const [state, setState] = useState(() => {
    const start = initial();
    if (!lockSecond) return start;
    const at = TextSelection.atStart(start.doc).from + 6;
    return start.reconfigure({
      plugins: [...start.plugins, createEditLock({ isLocked: (_, pos) => pos >= at })],
    });
  });
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      find={find}
      handleRef={handleRef}
      aria-label="Report"
    />
  );
}

installEditorDom();

async function openFindBar(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('textbox', { name: 'Report' }));
  await user.keyboard('{Control>}f{/Control}');
  return screen.findByRole('searchbox');
}

describe('DocumentFindBar', () => {
  it('DOCE-SEARCH-2.1 leaves focus in the document while the writer types', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const box = await openFindBar(user);
    expect(box).toHaveFocus();
    const document = screen.getByRole('textbox', { name: 'Report' });
    await user.click(document);
    await user.keyboard('More');
    expect(document).toHaveFocus();
    expect(document).toHaveTextContent('More');
    expect(box).toHaveValue('');
  });

  it('DOCE-SEARCH-2.1 DOCE-EDITOR-1.7 keeps the caret where the writer edits the query', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const box = await openFindBar(user);
    await user.keyboard('here');
    expect(box).toHaveValue('here');
    await user.type(box, 'T', { initialSelectionStart: 0, initialSelectionEnd: 0 });
    await user.keyboard(' ');
    expect(box).toHaveValue('T here');
    await user.keyboard('{Backspace}{Backspace}t');
    expect(box).toHaveValue('there');
    expect(await screen.findByText('1 of 1')).toBeInTheDocument();
  });

  it('DOCE-SEARCH-2.1 shows a search a host sets over what the writer typed', async () => {
    const user = userEvent.setup();
    const handleRef = createRef<DocumentEditorHandle>();
    render(<Harness handleRef={handleRef} />);
    const box = await openFindBar(user);
    await user.keyboard('Hel');
    act(() => {
      handleRef.current?.run(setSearch('there'));
    });
    await waitFor(() => expect(box).toHaveValue('there'));
  });

  it('DOCE-SEARCH-2.1 shows the find bar search a host set', async () => {
    const user = userEvent.setup();
    const handleRef = createRef<DocumentEditorHandle>();
    render(<Harness handleRef={handleRef} />);
    const box = await openFindBar(user);
    act(() => {
      handleRef.current?.run(setSearch('there', { caseSensitive: true }));
    });
    expect(box).toHaveValue('there');
    await user.click(screen.getByRole('button', { name: 'Find options' }));
    expect(await screen.findByRole('menuitemcheckbox', { name: 'Match case' })).toBeChecked();
  });
});

// Selects a word of the document through the handle.
function selectWord(handle: DocumentEditorHandle | null, word: string) {
  act(() => {
    handle?.run((state, dispatch) => {
      let from = -1;
      state.doc.descendants((node, pos) => {
        const at = node.isText ? (node.text ?? '').indexOf(word) : -1;
        if (from < 0 && at >= 0) from = pos + at;
        return from < 0;
      });
      dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, from, from + word.length)));
      return true;
    });
  });
}

describe('DocumentFindBar shortcuts', () => {
  it.each(['none', 'pane'] as const)(
    'DOCE-SEARCH-2.2 closes the inline search when the host changes find to %s',
    async (mode) => {
      const user = userEvent.setup();
      const handleRef = createRef<DocumentEditorHandle>();
      const { rerender } = render(<Harness handleRef={handleRef} />);
      await openFindBar(user);
      await user.keyboard('there');
      expect(await screen.findByText('1 of 1')).toBeInTheDocument();
      const view = handleRef.current?.view();
      if (!view) throw new Error('Expected a mounted editor');
      act(() => {
        handleRef.current?.run(setSearch('Hello', undefined, 'pane'));
      });
      rerender(<Harness handleRef={handleRef} find={mode} />);
      expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
      expect(searchState(view.state, 'find')?.query).toBe('');
      expect(searchState(view.state, 'pane')?.query).toBe('Hello');
      rerender(<Harness handleRef={handleRef} />);
      expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
      expect(await openFindBar(user)).toHaveValue('');
    },
  );

  it('DOCE-SEARCH-2.2 opens with Mod-F seeded with the selected text', async () => {
    const user = userEvent.setup();
    const handleRef = createRef<DocumentEditorHandle>();
    render(<Harness handleRef={handleRef} />);
    selectWord(handleRef.current, 'there');
    await user.keyboard('{Control>}f{/Control}');
    const box = await screen.findByRole('searchbox');
    expect(box).toHaveValue('there');
    expect(box).toHaveFocus();
  });

  it('DOCE-SEARCH-2.2 opens at the replacement with Mod-H, and Mod-F takes focus back to the box', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('textbox', { name: 'Report' }));
    await user.keyboard('{Control>}h{/Control}');
    const replacement = await screen.findByRole('textbox', { name: /Replace/ });
    await waitFor(() => expect(replacement).toHaveFocus());
    await user.keyboard('{Control>}f{/Control}');
    expect(screen.getByRole('searchbox')).toHaveFocus();
  });

  it('DOCE-SEARCH-2.2 opens from the handle, and only while the editor has a find bar', async () => {
    const handleRef = createRef<DocumentEditorHandle>();
    const { unmount } = render(<Harness handleRef={handleRef} />);
    act(() => {
      expect(handleRef.current?.openFind('replace')).toBe(true);
    });
    expect(await screen.findByRole('searchbox')).toBeInTheDocument();
    unmount();
    const withoutFind = createRef<DocumentEditorHandle>();
    render(<Harness handleRef={withoutFind} find="none" />);
    expect(withoutFind.current?.openFind()).toBe(false);
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('DOCE-SEARCH-2.3 DOCE-SEARCH-2.1 keeps replacement focus while crossing a lock', async () => {
    const user = userEvent.setup();
    const handleRef = createRef<DocumentEditorHandle>();
    render(<Harness handleRef={handleRef} lockSecond />);
    const query = await openFindBar(user);
    await user.type(query, 'he');
    await user.keyboard('{Control>}h{/Control}');
    const replacement = await screen.findByRole('textbox', { name: /Replace/ });
    await user.type(replacement, 'she');
    await user.keyboard('{F3}');
    expect(replacement).toHaveFocus();
    expect(replacement).toHaveValue('she');
    await waitFor(() => expect(screen.getByRole('button', { name: /^replace$/i })).toBeDisabled());
    expect(screen.getByRole('button', { name: /replace all/i })).toBeEnabled();
    await user.keyboard('{Shift>}{F3}{/Shift}');
    expect(replacement).toHaveFocus();
    await waitFor(() => expect(screen.getByRole('button', { name: /^replace$/i })).toBeEnabled());
    await user.keyboard('{Escape}');
    expect(screen.getByRole('textbox', { name: 'Report' })).toHaveFocus();
  });

  it('DOCE-SEARCH-2.3 steps through the matches with F3, Shift+F3 and Mod-G from the document and the box', async () => {
    const user = userEvent.setup();
    const handleRef = createRef<DocumentEditorHandle>();
    render(<Harness handleRef={handleRef} />);
    const current = () => {
      const view = handleRef.current?.view();
      return view ? searchState(view.state)?.current : undefined;
    };
    const box = await openFindBar(user);
    await user.keyboard('e');
    expect(await screen.findByText(/of 3$/)).toBeInTheDocument();
    const start = current() ?? 0;
    await user.keyboard('{F3}');
    expect(current()).toBe((start + 1) % 3);
    expect(box).toHaveFocus();
    await user.keyboard('{Shift>}{F3}{/Shift}');
    expect(current()).toBe(start);
    const document = screen.getByRole('textbox', { name: 'Report' });
    await user.click(document);
    await user.keyboard('{Control>}g{/Control}');
    expect(current()).toBe((start + 1) % 3);
    await user.keyboard('{Control>}{Shift>}g{/Shift}{/Control}');
    expect(current()).toBe(start);
    expect(document).toHaveFocus();
  });

  it('DOCE-SEARCH-2.3 searches a query typed just before F3, then steps from it', async () => {
    const user = userEvent.setup();
    const handleRef = createRef<DocumentEditorHandle>();
    render(<Harness handleRef={handleRef} />);
    await openFindBar(user);
    const view = handleRef.current?.view();
    if (!view) throw new Error('Expected a mounted editor');
    // Where the search of `e` alone would start, from the same selection.
    let searched = view.state;
    setSearch('e')(view.state, (tr) => {
      searched = view.state.apply(tr);
    });
    const start = searchState(searched)?.current ?? 0;
    await user.keyboard('e{F3}');
    expect(searchState(view.state)?.query).toBe('e');
    expect(searchState(view.state)?.current).toBe((start + 1) % 3);
    expect(await screen.findByText(`${((start + 1) % 3) + 1} of 3`)).toBeInTheDocument();
  });

  it('DOCE-SEARCH-2.3 leaves the find keys to the browser while the bar is closed', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const document = screen.getByRole('textbox', { name: 'Report' });
    await user.click(document);
    const event = new KeyboardEvent('keydown', { key: 'F3', bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('DOCE-SEARCH-2.3 closes the find bar with Escape in the document, focus staying there', async () => {
    const user = userEvent.setup();
    const handleRef = createRef<DocumentEditorHandle>();
    render(<Harness handleRef={handleRef} />);
    await openFindBar(user);
    await user.keyboard('there');
    expect(await screen.findByText('1 of 1')).toBeInTheDocument();
    const document = screen.getByRole('textbox', { name: 'Report' });
    await user.click(document);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('searchbox')).not.toBeInTheDocument());
    const view = handleRef.current?.view();
    expect(view && searchState(view.state)?.query).toBe('');
    expect(document).toHaveFocus();
  });
});

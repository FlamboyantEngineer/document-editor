import { act, render, screen, within } from '@testing-library/react';
import { EditorState, TextSelection } from 'prosemirror-state';
import { type RefObject, useEffect, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { countCommits } from '../../../test/render-counts.js';
import { createDocumentEditing, createPresence, type Peer, setPeers } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor } from './document-editor.js';
import { DocumentPresence } from './presence-avatars.js';

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'article' };

const GRACE: Peer = { id: 'grace', name: 'Grace', activity: 'editing', head: 14 };
const ALAN: Peer = { id: 'alan', name: 'Alan', activity: 'reviewing', head: 16 };
const PEERS = [GRACE, ALAN];

// The parts of the status bar and the banners, and the bar itself.
const STATUS_PARTS = new Set([
  'DocumentStatusBar',
  'StatusBar',
  'DocumentPageStatus',
  'DocumentWordStatus',
  'DocumentProofingStatus',
  'DocumentProofingLanguage',
  'DocumentModeStatus',
  'DocumentPresence',
  'DocumentBanners',
]);

const initial = () => {
  const state = EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Alpha beta gamma' }] }],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: [...createDocumentEditing(documentSchema), createPresence()],
  });
  return state.apply(setPeers(state, PEERS));
};

// How a test changes the editor's state from outside it, as the writer's keys do.
const change: RefObject<(edit: (state: EditorState) => EditorState) => void> = {
  current: () => undefined,
};

// The people, as an element that keeps its identity, so only what it reads draws it.
const people = <DocumentPresence />;

function Editor() {
  const [state, setState] = useState(initial);
  useEffect(() => {
    change.current = (edit) => setState(edit);
  }, []);
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      statusBar
      aria-label="Report"
    >
      {people}
    </DocumentEditor>
  );
}

// Where a text ends in the document.
function endOf(state: EditorState, text: string): number {
  let found = -1;
  state.doc.descendants((node, pos) => {
    const at = node.isText ? (node.text ?? '').indexOf(text) : -1;
    if (found < 0 && at >= 0) found = pos + at + text.length;
    return found < 0;
  });
  return found;
}

// The status parts drawn while `edit` changes the state, by name.
async function partsDrawnBy(edit: (state: EditorState) => EditorState) {
  const counts = await countCommits(async () => {
    await act(async () => {
      change.current(edit);
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
    });
  });
  return Object.fromEntries(
    Object.entries(counts.drawn).filter(([name]) => STATUS_PARTS.has(name)),
  );
}

// Types a text at the end of another, the caret after it.
const typeAfter = (text: string, typed: string) => (state: EditorState) => {
  const at = endOf(state, text);
  const tr = state.tr.setSelection(TextSelection.create(state.doc, at)).insertText(typed, at);
  return state.apply(tr);
};

installEditorDom();

describe('the status bar and the banners as the writer types', () => {
  it('DOCE-EDITOR-5.1 DOCE-EDITOR-7.1 draws no status part and no banner for a letter typed inside a word', async () => {
    render(<Editor />);
    // The caret inside a word first, so the letters after it change only the word.
    await partsDrawnBy(typeAfter('Alp', ''));
    for (const letter of ['x', 'y', 'z']) {
      expect(await partsDrawnBy(typeAfter('Alp', letter))).toEqual({});
    }
    const bar = screen.getByRole('group', { name: 'Document status' });
    expect(within(bar).getByText('3 words')).toBeInTheDocument();
  });

  it('DOCE-EDITOR-5.1 draws the words alone for a key that adds a word, with the new count', async () => {
    render(<Editor />);
    await partsDrawnBy(typeAfter('gamma', ''));
    expect(await partsDrawnBy(typeAfter('gamma', ' delta'))).toEqual({ DocumentWordStatus: 1 });
    const bar = screen.getByRole('group', { name: 'Document status' });
    expect(within(bar).getByText('4 words')).toBeInTheDocument();
  });

  it("DOCE-EDITOR-5.1 draws the words alone for a selection, with the selection's words", async () => {
    render(<Editor />);
    const drawn = await partsDrawnBy((state) =>
      state.apply(
        state.tr.setSelection(
          TextSelection.create(state.doc, endOf(state, 'Alpha') - 5, endOf(state, 'beta')),
        ),
      ),
    );
    expect(drawn).toEqual({ DocumentWordStatus: 1 });
    expect(screen.getByText(/2 of 3 words/)).toBeInTheDocument();
  });

  it('DOCE-COLLAB-1.3 draws the people when one of them changes, not as their carets move', async () => {
    render(<Editor />);
    expect(screen.getByRole('button', { name: /Alan/ })).toHaveAccessibleName(/Reviewing/);
    // Typing before their carets moves them.
    expect(await partsDrawnBy(typeAfter('Alp', 'x'))).toEqual({});
    const drawn = await partsDrawnBy((state) =>
      state.apply(setPeers(state, [GRACE, { ...ALAN, status: 'away' }])),
    );
    expect(drawn).toEqual({ DocumentPresence: 1 });
    expect(screen.getByRole('button', { name: /Alan/ })).toHaveAccessibleName(/Away/);
  });
});

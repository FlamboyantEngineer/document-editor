import { act, render, screen, within } from '@testing-library/react';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { type RefObject, useEffect, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { countCommits } from '../../../test/render-counts.js';
import { createDocumentEditing, setSearch } from '../../engine/index.js';
import { readDocumentFile, type TemplateFile } from '../../model/index.js';
import { DocumentEditor } from '../document-editor/document-editor.js';
import { DocumentSidePanel } from './document-side-panel.js';

const TEMPLATE: TemplateFile = { formatVersion: 1, id: 'article' };

// The side panels' parts and the base library's parts inside them, by name.
const PANEL_PARTS = new Set([
  'DocumentSidePanel',
  'PanelShell',
  'DockPanel',
  'DockPanelPane',
  'DocumentOutline',
  'OutlineBody',
  'GivenEditor',
  'SearchPaneOfEditor',
  'PropertiesOfEditor',
  'ContributorsOfEditor',
  'Outline',
  'OutlineItem',
  'DocumentSearchPane',
  'SearchPaneBody',
  'SearchPane',
  'DocumentProperties',
  'PropertyPanel',
  'PropertySection',
  'PropertyRow',
  'DocumentRows',
  'SectionRows',
  'SelectionRows',
  'DocumentContributors',
  'ContributorRow',
]);

const text = (value: string) => ({ type: 'text', text: value });

const initial = () =>
  EditorState.create({
    doc: readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              { type: 'heading', attrs: { id: 'h1h1h1h1', level: 1 }, content: [text('Scope')] },
              {
                type: 'paragraph',
                attrs: { id: 'p1p1p1p1', author: 'grace' },
                content: [text('Alpha beta gamma')],
              },
              { type: 'heading', attrs: { id: 'h2h2h2h2', level: 1 }, content: [text('Detail')] },
              { type: 'paragraph', attrs: { id: 'p2p2p2p2' }, content: [text('Delta')] },
            ],
          },
        ],
      },
      documentSchema,
    ).doc,
    plugins: createDocumentEditing(documentSchema),
  });

// How a test changes the editor's state from outside it, as the writer's keys do.
const change: RefObject<(edit: (state: EditorState) => EditorState) => void> = {
  current: () => undefined,
};

// A host writing both panels inline, so each of its renders gives the editor new elements.
function Editor({ end }: { end: 'properties' | 'contributors' }) {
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
      aria-label="Report"
      panels={{
        start: (
          <DocumentSidePanel position="start" panes={['outline', 'search']} template={TEMPLATE} />
        ),
        end: <DocumentSidePanel position="end" panes={[end]} template={TEMPLATE} />,
      }}
    />
  );
}

// Where a text ends in the document.
function endOf(state: EditorState, value: string): number {
  let found = -1;
  state.doc.descendants((node, pos) => {
    const at = node.isText ? (node.text ?? '').indexOf(value) : -1;
    if (found < 0 && at >= 0) found = pos + at + value.length;
    return found < 0;
  });
  return found;
}

// The panels' parts drawn while `edit` changes the state, by name.
async function panelsDrawnBy(edit: (state: EditorState) => EditorState) {
  const counts = await countCommits(async () => {
    await act(async () => {
      change.current(edit);
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
    });
  });
  return Object.fromEntries(Object.entries(counts.drawn).filter(([name]) => PANEL_PARTS.has(name)));
}

// Types a text at the end of another, the caret after it.
const typeAfter = (after: string, typed: string, author?: string) => (state: EditorState) => {
  const at = endOf(state, after);
  const tr = state.tr.setSelection(TextSelection.create(state.doc, at));
  // A writer's suggestion carries their name; the writer's own letters take the block's.
  const marks = author
    ? [documentSchema.mark('insertion', { dataId: `s-${author}`, dataAuthor: author })]
    : undefined;
  if (marks) tr.insert(at, documentSchema.text(typed, marks));
  else tr.insertText(typed, at);
  return state.apply(tr);
};

const running = (command: Command) => (state: EditorState) => {
  let next = state;
  command(state, (tr) => {
    next = state.apply(tr);
  });
  return next;
};

const panel = (name: string) => screen.getByRole('region', { name });

installEditorDom();

const row = (label: string) =>
  within(panel('Details')).getByText(label).closest('[role="row"], div, dt')?.parentElement;

describe('the side panels as the writer types', () => {
  it('DOCE-EDITOR-8.5 DOCE-OUTLINE-1.5 DOCE-EDITOR-1.7 draws nothing in the panels for a letter typed inside a word, though written inline', async () => {
    render(<Editor end="properties" />);
    await panelsDrawnBy(typeAfter('Alp', ''));
    for (const letter of ['x', 'y', 'z']) {
      // The host's elements are new, so the panel's own entry runs; nothing below it draws.
      expect(await panelsDrawnBy(typeAfter('Alp', letter))).toEqual({ DocumentSidePanel: 2 });
    }
  });

  it('DOCE-OUTLINE-2.1 DOCE-OUTLINE-1.5 draws the outline alone for a letter typed in a heading, with its new text', async () => {
    render(<Editor end="properties" />);
    await panelsDrawnBy(typeAfter('Detai', ''));
    const drawn = await panelsDrawnBy(typeAfter('Detai', 'x'));
    expect(drawn.OutlineBody).toBe(1);
    expect(drawn.DocumentProperties).toBeUndefined();
    expect(within(panel('Navigation')).getByRole('link', { name: 'Detaixl' })).toBeInTheDocument();
  });

  it('DOCE-OUTLINE-2.1 marks the heading the caret moves under as current', async () => {
    render(<Editor end="properties" />);
    await panelsDrawnBy(typeAfter('Alp', ''));
    const outline = within(panel('Navigation'));
    expect(outline.getByRole('link', { name: 'Scope' })).toHaveAttribute(
      'aria-current',
      'location',
    );
    await panelsDrawnBy(typeAfter('Del', ''));
    expect(outline.getByRole('link', { name: 'Detail' })).toHaveAttribute(
      'aria-current',
      'location',
    );
    expect(outline.getByRole('link', { name: 'Scope' })).not.toHaveAttribute('aria-current');
  });

  it('DOCE-EDITOR-8.4 shows the words, the style and the element of the caret as they change', async () => {
    render(<Editor end="properties" />);
    expect(row('Words')).toHaveTextContent('6');
    await panelsDrawnBy(typeAfter('gamma', ' omega'));
    expect(row('Words')).toHaveTextContent('7');
    expect(row('Style')).toHaveTextContent('Paragraph');
    await panelsDrawnBy(typeAfter('Scop', ''));
    expect(row('Style')).toHaveTextContent('Heading 1');
    expect(row('Element')).toHaveTextContent('h1h1h1h1');
  });

  it('DOCE-SEARCH-3.2 lists a match typed while the pane searches, and draws nothing for other letters', async () => {
    render(<Editor end="properties" />);
    await panelsDrawnBy(running(setSearch('mega', {}, 'pane')));
    expect(within(panel('Navigation')).queryAllByText(/mega/)).toHaveLength(0);
    await panelsDrawnBy(typeAfter('Alp', ''));
    expect(await panelsDrawnBy(typeAfter('Alp', 'x'))).toEqual({ DocumentSidePanel: 2 });
    await panelsDrawnBy(typeAfter('gamma', ' omega'));
    expect(within(panel('Navigation')).getAllByText('mega').length).toBeGreaterThan(0);
  });

  it('DOCE-COLLAB-3.4 lists a new writer, and draws no contributor for a letter by a known one', async () => {
    render(<Editor end="contributors" />);
    await panelsDrawnBy(typeAfter('Alp', ''));
    expect(await panelsDrawnBy(typeAfter('Alp', 'x'))).toEqual({ DocumentSidePanel: 2 });
    await panelsDrawnBy(typeAfter('gamma', 'new', 'ada'));
    expect(within(panel('Details')).getByText('ada')).toBeInTheDocument();
  });
});

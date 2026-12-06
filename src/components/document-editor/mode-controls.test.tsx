import { act, render, screen } from '@testing-library/react';
import { EditorState } from 'prosemirror-state';
import { Fragment } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { EditorStoreScope } from '../../../test/editor-store-scope.js';
import { countCommits } from '../../../test/render-counts.js';
import { createEditorContext, editingModeOf, type EditorContextOptions } from './editor-context.js';
import { DEFAULT_EDITOR_LABELS } from './editor-labels.js';
import { markupEntries, modeEntries, shellItems } from './mode-controls.js';

const contextOf = (options: Partial<EditorContextOptions> = {}) =>
  createEditorContext(null, EditorState.create({ schema: documentSchema }), {
    isEditable: true,
    labels: DEFAULT_EDITOR_LABELS,
    ...options,
  });

type Entry = {
  id: unknown;
  icon?: unknown;
  label?: string;
  isSelected?: boolean;
  isDisabled?: boolean;
  description?: unknown;
  onAction?: () => void;
};

const byId = (entries: readonly Entry[], id: string) => {
  const found = entries.find((entry) => entry.id === id);
  if (!found) throw new Error(`No ${id} entry.`);
  return found;
};

describe('the editor context', () => {
  it('DOCE-EDITOR-4.4 carries the mode, suggesting, markup, layout and zoom', () => {
    const context = contextOf({ isSuggesting: true, markup: 'simple', layout: 'web', zoom: 125 });
    expect(context).toMatchObject({
      mode: 'suggest',
      isSuggesting: true,
      markup: 'simple',
      layout: 'web',
      zoom: 125,
    });
    expect(contextOf()).toMatchObject({ mode: 'edit', markup: 'all', layout: 'page', zoom: 100 });
    expect(editingModeOf({ isEditable: false, isCommenting: true })).toBe('comment');
    expect(editingModeOf({ isEditable: false })).toBe('read');
    // A read document suggests nothing, whatever the host asked.
    expect(contextOf({ isEditable: false, isSuggesting: true }).isSuggesting).toBe(false);
  });
});

describe('the mode and markup controls', () => {
  it('DOCE-EDITOR-4.12 offers editing, suggesting and reading, each with its icon, and commenting only when listed', () => {
    const entries = modeEntries(contextOf(), { onModeChange: vi.fn() }) as Entry[];
    expect(entries.map((entry) => entry.label)).toEqual(['Editing', 'Suggesting', 'Reading']);
    expect(entries.every((entry) => entry.icon)).toBe(true);
    // The current mode is listed though the host lists it not.
    const commenting = contextOf({ isEditable: false, isCommenting: true });
    expect((modeEntries(commenting, {}) as Entry[]).map((entry) => entry.label)).toContain(
      'Commenting',
    );
  });

  it('DOCE-EDITOR-4.12 offers the modes listed, the current one selected, the unavailable ones with why', () => {
    const onModeChange = vi.fn();
    const entries = modeEntries(contextOf({ isSuggesting: true }), {
      onModeChange,
      modeReasons: { edit: 'Only suggestions here', suggest: 'Ignored for the current mode' },
      modes: ['edit', 'suggest', 'comment', 'read'],
    }) as Entry[];
    expect(entries.map((entry) => entry.label)).toEqual([
      'Editing',
      'Suggesting',
      'Commenting',
      'Reading',
    ]);
    expect(byId(entries, 'mode-suggest')).toMatchObject({ isSelected: true, isDisabled: false });
    expect(byId(entries, 'mode-edit')).toMatchObject({
      isDisabled: true,
      description: 'Only suggestions here',
    });
    byId(entries, 'mode-read').onAction?.();
    expect(onModeChange).toHaveBeenCalledWith('read');
  });

  it('DOCE-EDITOR-4.12 offers an unavailable markup disabled with why, never the current one', () => {
    const entries = markupEntries(contextOf({ markup: 'all' }), {
      markupReasons: { final: 'Needs markup here', all: 'Ignored for the current markup' },
    }) as Entry[];
    expect(byId(entries, 'markup-final')).toMatchObject({
      isDisabled: true,
      focusableWhenDisabled: true,
      description: 'Needs markup here',
    });
    expect(byId(entries, 'markup-all')).toMatchObject({ isSelected: true, isDisabled: false });
    expect(byId(entries, 'markup-simple')).toMatchObject({ isDisabled: false });
  });

  it('DOCE-EDITOR-4.12 offers no markup, change bars and inline markup', () => {
    const onMarkupChange = vi.fn();
    const entries = markupEntries(contextOf({ markup: 'simple' }), { onMarkupChange }) as Entry[];
    expect(entries.map((entry) => [entry.label, entry.isSelected])).toEqual([
      ['No markup', false],
      ['Change bars', true],
      ['Inline', false],
    ]);
    byId(entries, 'markup-all').onAction?.();
    expect(onMarkupChange).toHaveBeenCalledWith('all');
  });

  it('DOCE-EDITOR-4.12 names each trigger by what it controls, then the value it shows', () => {
    const context = contextOf({ isSuggesting: true, markup: 'simple' });
    const items = shellItems({ onModeChange: vi.fn(), onMarkupChange: vi.fn() });
    render(
      <EditorStoreScope context={context}>
        {items.map((item) => (
          <Fragment key={item.id}>{item.kind === 'custom' ? item.control : null}</Fragment>
        ))}
      </EditorStoreScope>,
    );
    expect(screen.getByRole('button', { name: 'Editing mode Suggesting' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Markup Change bars' })).toBeInTheDocument();
  });

  it('DOCE-EDITOR-4.12 draws each menu again only when what it shows changes', async () => {
    const items = shellItems({ onModeChange: vi.fn(), onMarkupChange: vi.fn() });
    // The items as the toolbar holds them, so only what they read draws them.
    const controls = items.map((item) => (
      <Fragment key={item.id}>{item.kind === 'custom' ? item.control : null}</Fragment>
    ));
    const first = contextOf({ markup: 'simple' });
    const { rerender } = render(<EditorStoreScope context={first}>{controls}</EditorStoreScope>);
    const menusDrawnBy = async (context: ReturnType<typeof contextOf>) => {
      const counts = await countCommits(async () => {
        rerender(<EditorStoreScope context={context}>{controls}</EditorStoreScope>);
        // The transition the menus draw in.
        await act(
          () =>
            new Promise((resolve) => {
              setTimeout(resolve, 20);
            }),
        );
      });
      return Object.fromEntries(
        Object.entries(counts.drawn).filter(
          ([name]) => name === 'ModeMenu' || name === 'MarkupMenu',
        ),
      );
    };
    // A new state in the same mode and markup, as a letter typed gives.
    const typed = { ...first, state: first.state.apply(first.state.tr.insertText('a', 1)) };
    expect(await menusDrawnBy(typed)).toEqual({});
    expect(await menusDrawnBy(contextOf({ isSuggesting: true, markup: 'simple' }))).toEqual({
      ModeMenu: 1,
    });
    expect(screen.getByRole('button', { name: 'Editing mode Suggesting' })).toBeInTheDocument();
  });
});

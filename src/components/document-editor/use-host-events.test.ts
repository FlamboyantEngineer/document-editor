import { renderHook } from '@testing-library/react';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentSchema, findNode } from '../../../test/document-markup.js';
import { ELEMENT_ID_PATTERN } from '../../model/element-id.js';
import { readDocumentFile } from '../../model/index.js';
import { useHostViewProps, useVariableTokenRepair } from './use-host-events.js';

let view: EditorView | null = null;

afterEach(() => {
  view?.destroy();
  view = null;
  vi.useRealTimers();
});

// A view of an empty document, and whether it reports holding focus.
function viewWithFocus(focused: () => boolean): EditorView {
  const doc = documentSchema.topNodeType.createAndFill();
  if (!doc) throw new Error('The document is valid');
  view = new EditorView(document.createElement('div'), { state: EditorState.create({ doc }) });
  vi.spyOn(view, 'hasFocus').mockImplementation(focused);
  return view;
}

describe('host notifications', () => {
  it('DOCE-EDITOR-6.1 tells the host of focus, then never of a focus the document lost meanwhile', () => {
    vi.useFakeTimers();
    const onFocusChange = vi.fn<(focused: boolean) => void>();
    const { result } = renderHook(() => useHostViewProps({ onFocusChange }));
    let focused = true;
    const shown = viewWithFocus(() => focused);
    result.current.focus?.(shown);
    vi.runAllTimers();
    expect(onFocusChange.mock.calls).toEqual([[true]]);
    result.current.focus?.(shown);
    focused = false;
    result.current.blur?.();
    vi.runAllTimers();
    expect(onFocusChange.mock.calls).toEqual([[true], [false]]);
  });

  it('DOCE-EDITOR-6.1 reports only the latest focus after a blur and refocus in one tick', () => {
    vi.useFakeTimers();
    const onFocusChange = vi.fn<(focused: boolean) => void>();
    const { result } = renderHook(() => useHostViewProps({ onFocusChange }));
    const shown = viewWithFocus(() => true);
    result.current.focus?.(shown);
    result.current.blur?.();
    result.current.focus?.(shown);
    vi.runAllTimers();
    expect(onFocusChange.mock.calls).toEqual([[false], [true]]);
  });

  it('DOCE-EDITOR-6.1 sends pending focus to the current notification callback', () => {
    vi.useFakeTimers();
    const first = vi.fn<(focused: boolean) => void>();
    const next = vi.fn<(focused: boolean) => void>();
    const { result, rerender } = renderHook(
      (onFocusChange) => useHostViewProps({ onFocusChange }),
      {
        initialProps: first,
      },
    );
    const shown = viewWithFocus(() => true);
    result.current.focus?.(shown);
    rerender(next);
    vi.runAllTimers();
    expect(first).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledExactlyOnceWith(true);
  });
});

// A view of a document whose paragraph holds `{{key}}` text, which the repair makes a variable.
function viewToRepair(): EditorView {
  const { doc } = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'By {{author}}' }] }],
        },
      ],
    },
    documentSchema,
  );
  view = new EditorView(document.createElement('div'), { state: EditorState.create({ doc }) });
  return view;
}

describe('repairing the document a view opens with', () => {
  it('DOCE-TEMPLATES-8.7 repairs a live view, its variables identified, and dispatches nothing to a destroyed one', () => {
    const live = viewToRepair();
    renderHook(() => useVariableTokenRepair(live, live.state, true));
    const variable = findNode(live.state.doc, 'template_variable');
    expect(variable?.attrs.variableKey).toBe('author');
    expect(String(variable?.attrs.dataId)).toMatch(ELEMENT_ID_PATTERN);
    const destroyed = viewToRepair();
    const state = destroyed.state;
    destroyed.destroy();
    const none = vi.spyOn(destroyed, 'dispatch');
    renderHook(() => useVariableTokenRepair(destroyed, state, true));
    expect(none).not.toHaveBeenCalled();
  });
});

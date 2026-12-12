import { undo } from 'prosemirror-history';
import { TextSelection } from 'prosemirror-state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { expectPresent } from '../../test/narrowing.js';
import { heldEngine } from '../../test/pages-fixtures.js';
import { canonicalState, mount, pageCount, textOf } from '../../test/projection-fixtures.js';
import { insertTypedText } from '../components/document-editor/typed-text.js';
import { BASE_TEMPLATE } from '../model/index.js';
import { createPagesTextEngine } from './text-engine.js';

beforeEach(() => {
  installFakeCanvas();
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function splitParagraph(text: string) {
  const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
  const { projection, drain } = mount({
    textEngine: heldEngine(engine),
    pageHeight: 80,
    state: canonicalState([], [text]),
  });
  drain();
  const { view } = projection;
  const doc = view.state.doc;
  if (pageCount(doc) < 2) throw new Error('Expected a split paragraph');
  const start = doc.child(0).child(0).child(1).firstChild?.content.size;
  if (!start) throw new Error('Expected a nonempty first part');
  const edge = projection.state.selection.$from.start() + start;
  const place = (side: -1 | 1) => {
    const at = expectPresent(projection.map.toProjection(edge, side));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
  };
  const press = (key: string, shiftKey = false) => {
    const event = new KeyboardEvent('keydown', { key, shiftKey, ctrlKey: true });
    return view.someProp('handleKeyDown', (handle) => handle(view, event));
  };
  const close = () => {
    projection.destroy();
    engine.destroy();
  };
  return { projection, edge, place, press, close };
}

describe('typing across page breaks', () => {
  it('DOCE-PAGINATION-7.11 a software keyboard deletes across a split once without joining pages', () => {
    const text = 'round '.repeat(200);
    const { projection, place, edge, close } = splitParagraph(text);
    place(1);
    const { view } = projection;
    const erase = (isComposing: boolean) =>
      view.dom.dispatchEvent(
        new InputEvent('beforeinput', {
          inputType: 'deleteContentBackward',
          isComposing,
          cancelable: true,
        }),
      );
    expect(erase(true)).toBe(true);
    expect(textOf(projection.state.doc)).toBe(text);
    expect(erase(false)).toBe(false);
    const at = edge - projection.state.selection.$head.start();
    const expected = text.slice(0, at - 1) + text.slice(at);
    expect(textOf(projection.state.doc)).toBe(expected);
    expect(textOf(projection.view.state.doc)).toBe(expected);
    expect(projection.state.selection.head).toBe(edge - 1);
    close();
  });

  it('DOCE-PAGINATION-7.11 handles a software Enter once and never repeats a physical Enter', () => {
    const { projection, place, close } = splitParagraph('round '.repeat(200));
    place(1);
    const { view } = projection;
    const enter = () =>
      view.dom.dispatchEvent(
        new InputEvent('beforeinput', { inputType: 'insertParagraph', cancelable: true }),
      );
    expect(enter()).toBe(false);
    expect(projection.state.selection.$from.parentOffset).toBe(0);
    const afterSoft = projection.state.doc;
    const physical = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    expect(view.dom.dispatchEvent(physical)).toBe(false);
    const afterPhysical = projection.state.doc;
    expect(afterPhysical.eq(afterSoft)).toBe(false);
    expect(enter()).toBe(true);
    expect(projection.state.doc.eq(afterPhysical)).toBe(true);
    close();
  });

  it('DOCE-PAGINATION-7.21 deletes the preceding word with its trailing spaces and undoes once', () => {
    const text = 'round '.repeat(200);
    const { projection, place, press, close } = splitParagraph(text);
    place(1);
    expect(press('Backspace')).toBe(true);
    expect(textOf(projection.state.doc)).toBe(text.slice(6));
    expect(textOf(projection.view.state.doc)).toBe(text.slice(6));
    projection.run(undo);
    expect(textOf(projection.state.doc)).toBe(text);
    close();
  });

  it('DOCE-PAGINATION-7.21 extends a selection over a word and deletes that selection alone', () => {
    const text = 'round '.repeat(200);
    const { projection, place, press, edge, close } = splitParagraph(text);
    place(-1);
    expect(press('ArrowRight', true)).toBe(true);
    expect(projection.state.selection).toMatchObject({ anchor: edge, head: edge + 5 });
    expect(press('Delete')).toBe(true);
    expect(textOf(projection.state.doc)).toHaveLength(text.length - 5);
    expect(projection.state.selection.head).toBe(edge);
    close();
  });

  it('DOCE-PAGINATION-7.21 removes the rest of one long word, including its later fragments', () => {
    const text = 'A ' + 'x'.repeat(900) + ' B';
    const { projection, place, press, edge, close } = splitParagraph(text);
    place(-1);
    expect(press('Delete')).toBe(true);
    const prefix = text.slice(0, edge - projection.state.selection.$head.start());
    expect(textOf(projection.state.doc)).toBe(prefix + ' B');
    expect(textOf(projection.view.state.doc)).toBe(prefix + ' B');
    close();
  });

  it('DOCE-PAGINATION-7.11 types with the same formatting at the start of a continuation as at the end of the preceding page', () => {
    const { projection, edge, place, close } = splitParagraph('round '.repeat(200));
    const { state, view } = projection;
    const em = state.schema.mark('em');
    projection.dispatch(state.tr.addMark(edge - 1, edge, em));
    place(1);
    const input = new InputEvent('beforeinput', {
      data: 'new',
      inputType: 'insertText',
      cancelable: true,
    });
    expect(insertTypedText(view, input)).toBe(true);
    expect(projection.state.doc.textBetween(edge, edge + 3)).toBe('new');
    expect(projection.state.doc.rangeHasMark(edge, edge + 3, em)).toBe(true);
    expect(projection.state.selection.head).toBe(edge + 3);
    close();
  });
});

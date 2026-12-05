import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { appendElement } from '../../../test/elements.js';
import { holdUpdates, inputWaits } from './held-keys.js';

// The browser's report of input waiting for the page, as a test sets it.
const waiting = { now: false };
Object.defineProperty(window.navigator, 'scheduling', {
  configurable: true,
  value: { isInputPending: () => waiting.now },
});

afterEach(() => {
  waiting.now = false;
  document.body.replaceChildren();
});

const viewOf = () =>
  new EditorView(appendElement(document.body, 'div'), {
    state: EditorState.create({ schema: documentSchema }),
  });

const pause = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

describe('holdUpdates', () => {
  it('DOCE-EDITOR-1.11 sends the updates that came while input waited together, in their order', async () => {
    const view = viewOf();
    const sent: string[] = [];
    const send = (update: string) => sent.push(update);
    const hold = holdUpdates<string>();
    waiting.now = true;
    expect(inputWaits(view)).toBe(true);
    hold('a', send, view);
    hold('b', send, view);
    expect(sent).toEqual([]);
    waiting.now = false;
    hold('c', send, view);
    expect(sent).toEqual(['a', 'b', 'c']);
    // Once the waiting input is done, the updates held are sent without a later one.
    waiting.now = true;
    hold('d', send, view);
    await pause();
    expect(sent).toEqual(['a', 'b', 'c', 'd']);
    view.destroy();
  });

  it('DOCE-EDITOR-1.11 sends each update at once where the browser tells no waiting input', () => {
    const view = viewOf();
    Object.defineProperty(window.navigator, 'scheduling', { configurable: true, value: {} });
    const sent: string[] = [];
    holdUpdates<string>()('a', (update) => sent.push(update), view);
    expect(sent).toEqual(['a']);
    Object.defineProperty(window.navigator, 'scheduling', {
      configurable: true,
      value: { isInputPending: () => waiting.now },
    });
    view.destroy();
  });
});

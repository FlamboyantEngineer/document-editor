import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { createTypingReveal } from './typing-reveal.js';

// Counts the reveals, each finding the caret unless a test says otherwise.
const revealCaret = vi.fn<(view: EditorView) => boolean>();

// A view in a scrolling area, and frames run by hand.
function setup() {
  const scroller = document.createElement('div');
  scroller.style.overflowY = 'auto';
  const dom = document.createElement('div');
  scroller.append(dom);
  document.body.append(scroller);
  const view = new EditorView(
    { mount: dom },
    { state: EditorState.create({ schema: documentSchema }) },
  );
  const frames: (() => void)[] = [];
  const reveal = createTypingReveal({
    view,
    revealCaret,
    schedule: (run) => {
      frames.push(run);
      return () => frames.splice(frames.indexOf(run), 1);
    },
  });
  const frame = () => {
    for (const run of frames.splice(0)) run();
  };
  return { reveal, frame, scroller };
}

describe('createTypingReveal', () => {
  beforeEach(() => {
    revealCaret.mockReset().mockReturnValue(true);
    document.body.replaceChildren();
  });

  it('DOCE-EDITING-2.12 reveals the caret once a frame at most, however many keys it takes', () => {
    const { reveal, frame } = setup();
    for (let key = 0; key < 300; key += 1) reveal.typed();
    frame();
    expect(revealCaret).toHaveBeenCalledTimes(1);
  });

  it('DOCE-EDITING-2.12 reads nothing for keys typed while the caret stays in view on its line', () => {
    const { reveal, frame } = setup();
    reveal.typed();
    frame();
    for (let key = 0; key < 20; key += 1) {
      reveal.typed();
      frame();
    }
    expect(revealCaret).toHaveBeenCalledTimes(1);
  });

  it('DOCE-EDITING-2.12 reveals again after a scroll it did not make', () => {
    const { reveal, frame, scroller } = setup();
    reveal.typed();
    frame();
    scroller.scrollTop = 400;
    scroller.dispatchEvent(new Event('scroll'));
    reveal.typed();
    frame();
    expect(revealCaret).toHaveBeenCalledTimes(2);
  });

  it('DOCE-EDITING-2.12 reveals again once the pages typed in are laid out, as a typed line wraps', () => {
    const { reveal, frame } = setup();
    reveal.typed();
    frame();
    reveal.typed();
    frame();
    expect(revealCaret).toHaveBeenCalledTimes(1);
    reveal.laidOut();
    frame();
    expect(revealCaret).toHaveBeenCalledTimes(2);
  });

  it('DOCE-EDITING-2.12 leaves the writer where they scrolled after typing, at the layout that follows', () => {
    const { reveal, frame, scroller } = setup();
    reveal.typed();
    frame();
    reveal.typed();
    scroller.scrollTop = 900;
    scroller.dispatchEvent(new Event('scroll'));
    reveal.laidOut();
    frame();
    expect(revealCaret).toHaveBeenCalledTimes(1);
  });

  it('DOCE-EDITING-2.12 leaves a layout with nothing typed to what moved the caret', () => {
    const { reveal, frame } = setup();
    reveal.laidOut();
    frame();
    expect(revealCaret).not.toHaveBeenCalled();
  });

  it('DOCE-EDITING-2.12 checks the caret again at the first key after a layout', () => {
    const { reveal, frame } = setup();
    reveal.typed();
    frame();
    reveal.laidOut();
    reveal.typed();
    frame();
    expect(revealCaret).toHaveBeenCalledTimes(2);
  });

  it('stops watching its scroller and drops a pending reveal', () => {
    const { reveal, frame, scroller } = setup();
    reveal.typed();
    frame();
    reveal.typed();
    reveal.stop();
    frame();
    scroller.dispatchEvent(new Event('scroll'));
    expect(revealCaret).toHaveBeenCalledTimes(1);
  });
});

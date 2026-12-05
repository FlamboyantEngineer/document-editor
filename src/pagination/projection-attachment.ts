import type { EditorView } from 'prosemirror-view';
import { frameIn } from './layout-triggers.js';
import { bindPageMaps } from './page-map.js';
import { requestLayout, type Session } from './projection-session.js';
import { createTypingReveal } from './typing-reveal.js';

/** Connects the projection's layout and editing listeners to the view that shows it. */
export function bindProjectionView(session: Session) {
  let detach: (() => void) | null = null;
  return {
    attach: (view: EditorView) => {
      detach?.();
      session.view = view;
      const unbind = bindPageMaps(view, session.pageMaps.read);
      const unwatch = session.edits.watch(view);
      const { schedule = frameIn(session.options.element) } = session.options;
      const reveal = createTypingReveal({ view, schedule });
      session.reveal = reveal;
      const release = () => {
        if (detach !== release) return;
        unwatch();
        reveal.stop();
        session.reveal = undefined;
        unbind();
        detach = null;
        session.view = null;
        const stop = session.cancelComposition;
        session.cancelComposition = null;
        if (stop) {
          stop();
          requestLayout(session);
        }
      };
      detach = release;
      return release;
    },
    detach: () => detach?.(),
  };
}

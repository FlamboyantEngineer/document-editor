// A paged projection in a view of its own: the projection's pages rendered by a ProseMirror view
// mounted where the caller says, read-only to the browser's edits, which it routes to the
// canonical state (`createPagedProjection`).

import { type DirectEditorProps, type EditorProps, EditorView } from 'prosemirror-view';
import { keepInputAfterFocus } from '../utils/dom-selection.js';
import {
  createPagedProjection,
  type PagedProjection,
  type PagedProjectionOptions,
} from './projection.js';

/** How a projection with a view of its own is set up. */
export interface ProjectionViewOptions extends Omit<
  PagedProjectionOptions,
  'onProjection' | 'element'
> {
  /** Where the projection view mounts, the element the projection is in (`element`). */
  readonly mount: HTMLElement;
  /** The node views the pages render with. */
  readonly nodeViews?: EditorProps['nodeViews'];
  /** The attributes of the view's element, such as the class a stylesheet styles the pages by. */
  readonly attributes?: EditorProps['attributes'];
}

/** A paged projection with the view that renders it. */
export interface ProjectionView extends PagedProjection {
  /** The view that shows the pages. */
  readonly view: EditorView;
}

/** Shows a canonical state on pages in a view of its own, routing input on them back to it. */
export function createProjectionView(options: ProjectionViewOptions): ProjectionView {
  let view: EditorView | null = null;
  const projection = createPagedProjection({
    ...options,
    element: options.mount,
    onProjection: (state) => view?.updateState(state),
  });
  const props: DirectEditorProps = {
    state: projection.projection,
    nodeViews: options.nodeViews ?? {},
    dispatchTransaction: (tr) => projection.receive(tr),
    // A key right after focus keeps its selection on a busy page (DOCE-PAGINATION-7.22).
    handleDOMEvents: keepInputAfterFocus(undefined),
  };
  if (options.attributes) props.attributes = options.attributes;
  const shown = new EditorView(options.mount, props);
  view = shown;
  const detach = projection.attach(shown);
  const { destroy } = projection;
  return Object.assign(projection, {
    view: shown,
    destroy() {
      detach();
      try {
        shown.destroy();
      } finally {
        destroy();
      }
    },
  });
}
